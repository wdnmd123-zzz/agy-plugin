import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  evaluateRecovery,
  fetchQuotaSummary,
  inspectConversationDbForQuotaPause,
  isGroupRecovered,
  loopbackFetch,
  matchQuotaGroup,
  sanitizeDiagnostic,
} from './quota.mjs';
import {
  drainHookEvents,
  MAX_HISTORY_ITEMS,
  sanitizeResumePrompt,
} from './store.mjs';

const MIN_POST_FAIL_RETRY_MS = 60_000;
const RESUMING_RECONCILE_MS = 45_000;
const DB_SCAN_INTERVAL_MS = 20_000;
const DB_SCAN_MAX_AGE_MS = 6 * 3600_000;
const UI_ACTIVE_TTL_MS = 10_000;
const RATE_LIMIT_PAUSE_MS = 15 * 60_000;
const TRANSIENT_BACKOFF_MS = [2 * 60_000, 5 * 60_000, 10 * 60_000];
const CONV_ID_RE = /^[0-9a-zA-Z_-]{8,128}$/;

export function isValidConversationId(cid) {
  return typeof cid === 'string' && CONV_ID_RE.test(cid.trim());
}

export async function getConversation(
  cid,
  {
    lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS,
    csrf = process.env.ANTIGRAVITY_CSRF_TOKEN,
    fetchImpl = loopbackFetch,
    timeoutMs = 5000,
  } = {},
) {
  if (!lsAddr || !csrf) {
    return { ok: false, notFound: false, conversation: null, error: 'Missing LS credentials' };
  }
  try {
    const res = await fetchImpl(`http://${lsAddr}/product.v1.ConversationService/GetConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ conversationId: cid }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404) {
      return { ok: false, notFound: true, conversation: null, error: 'Not found' };
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      const notFound = /not.?found/i.test(txt);
      return { ok: false, notFound, conversation: null, error: `HTTP ${res.status}` };
    }
    const conversation = await res.json();
    return { ok: true, notFound: false, conversation, error: null };
  } catch (err) {
    return {
      ok: false,
      notFound: false,
      conversation: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function listConversations({
  lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS,
  csrf = process.env.ANTIGRAVITY_CSRF_TOKEN,
  fetchImpl = loopbackFetch,
  pageSize = 20,
  timeoutMs = 5000,
} = {}) {
  if (!lsAddr || !csrf) {
    return { ok: false, conversations: [], error: 'Missing LS credentials' };
  }
  try {
    const res = await fetchImpl(`http://${lsAddr}/product.v1.ConversationService/ListConversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ pageSize, includeArchived: false }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, conversations: [], error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const conversations = Array.isArray(data?.conversations) ? data.conversations : [];
    return { ok: true, conversations, error: null };
  } catch (err) {
    return {
      ok: false,
      conversations: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function buildAgentApiSendArgs(conversationId, prompt, env = process.env) {
  const safePrompt = sanitizeResumePrompt(prompt);
  const exe = String(env?.ANTIGRAVITY_AGENTAPI_EXE || '').trim();
  const baseArgs = ['send-message', '--as-user', conversationId, safePrompt];
  if (exe) {
    return { file: exe, args: ['agentapi', ...baseArgs] };
  }
  return { file: 'agentapi', args: baseArgs };
}

export function sendResumeMessage(
  conversationId,
  prompt,
  { projectId = '', env = process.env, execFileImpl = execFile, timeoutMs = 30_000 } = {},
) {
  const { file, args } = buildAgentApiSendArgs(conversationId, prompt, env);
  const childEnv = { ...env };
  if (projectId) childEnv.ANTIGRAVITY_PROJECT_ID = projectId;
  return new Promise((resolve) => {
    execFileImpl(
      file,
      args,
      {
        encoding: 'utf8',
        env: childEnv,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
        timeout: timeoutMs,
      },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            error: sanitizeDiagnostic(stderr || err.message || String(err)),
          });
          return;
        }
        resolve({
          ok: true,
          output: String(stdout || '').trim(),
          error: null,
        });
      },
    );
  });
}

export function resolveTranscriptPath(conversationId, hintPath = '') {
  if (hintPath && existsSync(hintPath)) return hintPath;
  if (!isValidConversationId(conversationId)) return '';
  const home = homedir();
  for (const product of ['antigravity', 'antigravity-cli', 'antigravity-ide']) {
    const p = join(home, '.gemini', product, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
    if (existsSync(p)) return p;
  }
  return '';
}

export function hasUserActivityAfter(transcriptPath, afterMs, maxBytes = 131_072) {
  if (!transcriptPath || !afterMs || !existsSync(transcriptPath)) return false;
  let fd;
  try {
    const st = statSync(transcriptPath);
    if (!st.isFile() || st.size <= 0) return false;
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    const buf = Buffer.allocUnsafe(len);
    fd = openSync(transcriptPath, 'r');
    readSync(fd, buf, 0, len, start);
    const lines = buf.toString('utf8').split(/\r?\n/);
    if (start > 0 && lines.length > 0) lines.shift();
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line || !line.trim()) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (obj?.type !== 'USER_INPUT') continue;
      const ts = Date.parse(String(obj.created_at || ''));
      if (Number.isFinite(ts) && ts > afterMs + 5_000) return true;
      break;
    }
  } catch {
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
  return false;
}

export function createResumeCoordinator({
  settingsStore,
  stateStore,
  eventsDir,
  conversationsDir = join(homedir(), '.gemini', 'antigravity', 'conversations'),
  fetchQuotaFn = fetchQuotaSummary,
  getConversationFn = getConversation,
  listConversationsFn = listConversations,
  inspectDbFn = inspectConversationDbForQuotaPause,
  sendResumeFn = sendResumeMessage,
  now = () => Date.now(),
  env = process.env,
  sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  let state = stateStore.read();
  let lastQuota = {
    ok: false,
    kind: 'idle',
    groups: [],
    status: 0,
    error: null,
    checkedAt: 0,
  };
  let lastQuotaAttemptAt = 0;
  let quotaPausedUntil = 0;
  let transientErrors = 0;
  let lastDbScanAt = 0;
  let lastUiSeenAt = 0;
  let ticking = false;
  let dirtyTick = false;
  let timer = null;
  let stopped = false;

  const persist = () => {
    state = stateStore.write(state);
  };

  const pushHistory = (entry) => {
    const item = {
      at: now(),
      ...entry,
    };
    state.history = [item, ...(state.history || [])].slice(0, MAX_HISTORY_ITEMS);
  };

  const waitingItems = () =>
    Object.values(state.queue).filter((item) => item.status === 'waiting');

  const resumingItems = () =>
    Object.values(state.queue).filter((item) => item.status === 'resuming');

  const touchUi = () => {
    lastUiSeenAt = now();
  };

  const isUiActive = () => lastUiSeenAt > 0 && now() - lastUiSeenAt < UI_ACTIVE_TTL_MS;

  function computeQuotaPollIntervalMs(items) {
    if (items.length === 0) return isUiActive() ? 30_000 : Infinity;
    const t = now();
    let earliestTarget = Infinity;
    for (const item of items) {
      if (item.nextCheckAtMs && item.nextCheckAtMs > t) {
        earliestTarget = Math.min(earliestTarget, item.nextCheckAtMs);
      }
      if (item.parsedResetAt && item.parsedResetAt > t) {
        earliestTarget = Math.min(earliestTarget, item.parsedResetAt);
      }
    }
    if (!Number.isFinite(earliestTarget)) return 60_000;
    const remaining = earliestTarget - t;
    if (remaining <= 10 * 60_000) return 30_000;
    return 120_000;
  }

  async function refreshQuota({ force = false } = {}) {
    const t = now();
    if (!force && quotaPausedUntil > t) return lastQuota;
    if (!force && t - lastQuotaAttemptAt < 10_000) return lastQuota;
    lastQuotaAttemptAt = t;

    const res = await fetchQuotaFn({
      lsAddr: env.ANTIGRAVITY_LS_ADDRESS,
      csrf: env.ANTIGRAVITY_CSRF_TOKEN,
    });
    if (res?.ok) {
      transientErrors = 0;
      quotaPausedUntil = 0;
      lastQuota = {
        ok: true,
        kind: 'ok',
        groups: res.groups || [],
        status: res.status || 200,
        error: null,
        checkedAt: t,
      };
      return lastQuota;
    }

    if (res?.kind === 'rate_limited') {
      quotaPausedUntil = t + RATE_LIMIT_PAUSE_MS;
    } else {
      const idx = Math.min(transientErrors, TRANSIENT_BACKOFF_MS.length - 1);
      transientErrors += 1;
      quotaPausedUntil = t + TRANSIENT_BACKOFF_MS[idx];
    }
    lastQuota = {
      ...lastQuota,
      ok: false,
      kind: res?.kind || 'transient',
      status: res?.status || 0,
      error: res?.error || 'Quota check failed',
      checkedAt: t,
    };
    return lastQuota;
  }

  function applyHookEvents() {
    const events = drainHookEvents(eventsDir);
    if (events.length === 0) return false;
    let changed = false;

    for (const ev of events) {
      const cid = String(ev?.conversationId || '').trim();
      if (!isValidConversationId(cid)) continue;
      const evAt = Number(ev?.at || now());

      if (ev.type === 'quota_paused') {
        const prev = state.queue[cid];
        const exhaustedGroups =
          lastQuota.ok && Array.isArray(lastQuota.groups)
            ? lastQuota.groups.filter((g) => !isGroupRecovered(g)).map((g) => g.displayName)
            : prev?.exhaustedGroups || [];
        const matched = lastQuota.ok
          ? matchQuotaGroup(ev.modelName || prev?.modelName || '', lastQuota.groups, exhaustedGroups)
          : [];
        const matchedGroup = matched.length > 0 ? matched.map((g) => g.displayName).join(', ') : prev?.matchedGroup || null;
        const isRePause = prev && prev.status === 'resuming';

        state.queue[cid] = {
          conversationId: cid,
          title: ev.title || prev?.title || '',
          modelName: ev.modelName || prev?.modelName || 'auto',
          projectId: ev.projectId || prev?.projectId || '',
          transcriptPath: ev.transcriptPath || prev?.transcriptPath || '',
          errorKind: ev.errorKind || 'quota_exhausted',
          error: sanitizeDiagnostic(ev.error || prev?.error || ''),
          pausedAt: Number(ev.pausedAt || evAt),
          parsedResetAt: ev.parsedResetAt || null,
          exhaustedGroups,
          matchedGroup,
          status: 'waiting',
          statusReason: isRePause ? '续聊后仍受额度限制，继续等待恢复' : '已捕获额度暂停，等待恢复',
          attempts: prev?.attempts || 0,
          lastAttemptAt: prev?.lastAttemptAt || 0,
          nextRetryAt: isRePause ? evAt + MIN_POST_FAIL_RETRY_MS : 0,
          nextCheckAtMs: null,
          fingerprint: ev.fingerprint || prev?.fingerprint || '',
          source: ev.source || 'hook',
        };
        if (isRePause) {
          pushHistory({
            conversationId: cid,
            title: state.queue[cid].title || cid.slice(0, 8),
            action: 'repaused',
            detail: state.queue[cid].error || '续聊后再次触发额度限制',
          });
        } else if (!prev) {
          pushHistory({
            conversationId: cid,
            title: state.queue[cid].title || cid.slice(0, 8),
            action: 'queued',
            detail: `检测到${state.queue[cid].errorKind === 'rate_limited' ? '限流' : '额度耗尽'}，已加入等待队列`,
          });
        }
        changed = true;
      } else if (ev.type === 'user_canceled') {
        const prev = state.queue[cid];
        if (prev) {
          if (prev.fingerprint) state.dismissedFingerprints[cid] = prev.fingerprint;
          pushHistory({
            conversationId: cid,
            title: prev.title || cid.slice(0, 8),
            action: 'canceled',
            detail: '检测到手动取消，已移出队列',
          });
          delete state.queue[cid];
          changed = true;
        }
      } else if (ev.type === 'turn_completed') {
        const prev = state.queue[cid];
        if (prev) {
          if (prev.fingerprint) state.handledFingerprints[cid] = prev.fingerprint;
          pushHistory({
            conversationId: cid,
            title: prev.title || cid.slice(0, 8),
            action: prev.status === 'resuming' ? 'completed' : 'cleared',
            detail: prev.status === 'resuming' ? '自动续聊回合已完成' : '对话已完成新回合，已移出队列',
          });
          delete state.queue[cid];
          changed = true;
        }
      } else if (ev.type === 'turn_started') {
        const prev = state.queue[cid];
        if (prev && prev.status === 'waiting') {
          if (prev.fingerprint) state.handledFingerprints[cid] = prev.fingerprint;
          pushHistory({
            conversationId: cid,
            title: prev.title || cid.slice(0, 8),
            action: 'user_resumed',
            detail: '检测到对话已自行启动新回合，已移出队列',
          });
          delete state.queue[cid];
          changed = true;
        }
      }
    }

    if (changed) persist();
    return changed;
  }

  async function runDbFallbackScan(settings) {
    if (!settings.enableDbFallback) return false;
    const t = now();
    if (t - lastDbScanAt < DB_SCAN_INTERVAL_MS) return false;
    lastDbScanAt = t;

    const listRes = await listConversationsFn({
      lsAddr: env.ANTIGRAVITY_LS_ADDRESS,
      csrf: env.ANTIGRAVITY_CSRF_TOKEN,
      pageSize: 20,
    });
    if (!listRes?.ok) return false;

    let changed = false;
    for (const conv of listRes.conversations || []) {
      const cid = String(conv?.id || '').trim();
      if (!isValidConversationId(cid)) continue;
      if (state.queue[cid]) continue;
      if (conv?.annotations?.archived) continue;
      if (conv?.metadata?.parentConversationId) continue;
      if (conv?.state?.runState !== 'RUN_STATE_IDLE') continue;
      const updatedMs = Date.parse(String(conv?.state?.updateTime || ''));
      if (!Number.isFinite(updatedMs) || t - updatedMs > DB_SCAN_MAX_AGE_MS) continue;

      const dbPath = join(conversationsDir, `${cid}.db`);
      if (!existsSync(dbPath)) continue;
      const hit = await inspectDbFn(dbPath);
      if (!hit?.fingerprint) continue;
      if (state.dismissedFingerprints[cid] === hit.fingerprint) continue;
      if (state.handledFingerprints[cid] === hit.fingerprint) continue;

      state.queue[cid] = {
        conversationId: cid,
        title: conv?.annotations?.title || conv?.state?.summary || '',
        modelName: hit.modelName || 'auto',
        projectId: conv?.metadata?.projectId || '',
        transcriptPath: resolveTranscriptPath(cid),
        errorKind: hit.errorKind,
        error: hit.error,
        pausedAt: hit.pausedAt || updatedMs || t,
        parsedResetAt: null,
        exhaustedGroups: [],
        matchedGroup: null,
        status: 'waiting',
        statusReason: '本地异常兜底识别，等待额度恢复',
        attempts: 0,
        lastAttemptAt: 0,
        nextRetryAt: 0,
        nextCheckAtMs: null,
        fingerprint: hit.fingerprint,
        source: 'db_fallback',
      };
      pushHistory({
        conversationId: cid,
        title: state.queue[cid].title || cid.slice(0, 8),
        action: 'queued_fallback',
        detail: '通过本地数据库扫描补录暂停对话',
      });
      changed = true;
    }

    if (changed) persist();
    return changed;
  }

  async function reconcileResumingItems() {
    const items = resumingItems();
    if (items.length === 0) return false;
    const t = now();
    let changed = false;

    for (const item of items) {
      if (t - Number(item.lastAttemptAt || 0) < RESUMING_RECONCILE_MS) continue;
      const convRes = await getConversationFn(item.conversationId, {
        lsAddr: env.ANTIGRAVITY_LS_ADDRESS,
        csrf: env.ANTIGRAVITY_CSRF_TOKEN,
      });
      if (convRes?.notFound) {
        delete state.queue[item.conversationId];
        changed = true;
        continue;
      }
      if (!convRes?.ok) continue;
      const runState = convRes.conversation?.state?.runState;
      if (runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_IDLE') {
        if (item.fingerprint) state.handledFingerprints[item.conversationId] = item.fingerprint;
        pushHistory({
          conversationId: item.conversationId,
          title: item.title || item.conversationId.slice(0, 8),
          action: 'resumed_ok',
          detail: runState === 'RUN_STATE_RUNNING' ? '对话已成功恢复运行' : '已发送续聊指令且无新额度报错',
        });
        delete state.queue[item.conversationId];
        changed = true;
      }
    }

    if (changed) persist();
    return changed;
  }

  async function executeResumeForItem(item, settings, { manual = false, beforeSend = null } = {}) {
    const cid = item.conversationId;
    const t = now();
    if (!manual && item.attempts >= settings.maxRetries) {
      if (item.fingerprint) state.dismissedFingerprints[cid] = item.fingerprint;
      pushHistory({
        conversationId: cid,
        title: item.title || cid.slice(0, 8),
        action: 'max_retries',
        detail: `已达到最大重试次数 (${settings.maxRetries})，停止自动续聊`,
      });
      delete state.queue[cid];
      persist();
      return { ok: false, skipped: true, reason: 'max_retries' };
    }

    const convRes = await getConversationFn(cid, {
      lsAddr: env.ANTIGRAVITY_LS_ADDRESS,
      csrf: env.ANTIGRAVITY_CSRF_TOKEN,
    });
    if (convRes?.notFound) {
      pushHistory({
        conversationId: cid,
        title: item.title || cid.slice(0, 8),
        action: 'skipped',
        detail: '对话已不存在，已移出队列',
      });
      delete state.queue[cid];
      persist();
      return { ok: false, skipped: true, reason: 'not_found' };
    }

    let projectId = item.projectId || '';
    if (convRes?.ok && convRes.conversation) {
      const conv = convRes.conversation;
      if (conv?.annotations?.archived) {
        pushHistory({
          conversationId: cid,
          title: item.title || cid.slice(0, 8),
          action: 'skipped',
          detail: '对话已归档，已移出队列',
        });
        delete state.queue[cid];
        persist();
        return { ok: false, skipped: true, reason: 'archived' };
      }
      if (conv?.metadata?.parentConversationId) {
        delete state.queue[cid];
        persist();
        return { ok: false, skipped: true, reason: 'subagent' };
      }
      const runState = conv?.state?.runState;
      if (runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING') {
        if (item.fingerprint) state.handledFingerprints[cid] = item.fingerprint;
        pushHistory({
          conversationId: cid,
          title: item.title || cid.slice(0, 8),
          action: 'skipped',
          detail: '对话正在运行中，无需重复续聊',
        });
        delete state.queue[cid];
        persist();
        return { ok: false, skipped: true, reason: 'already_running' };
      }
      if (!item.title && (conv?.annotations?.title || conv?.state?.summary)) {
        item.title = conv.annotations.title || conv.state.summary;
      }
      if (conv?.metadata?.projectId) {
        projectId = conv.metadata.projectId;
        item.projectId = projectId;
      }
    }

    if (!manual) {
      const transcriptPath = resolveTranscriptPath(cid, item.transcriptPath);
      if (hasUserActivityAfter(transcriptPath, item.pausedAt)) {
        if (item.fingerprint) state.handledFingerprints[cid] = item.fingerprint;
        pushHistory({
          conversationId: cid,
          title: item.title || cid.slice(0, 8),
          action: 'user_resumed',
          detail: '检测到你在暂停后已手动发消息，跳过自动续聊',
        });
        delete state.queue[cid];
        persist();
        return { ok: false, skipped: true, reason: 'user_resumed' };
      }
    }

    if (beforeSend) {
      await beforeSend();
      if (stopped) return { ok: false, skipped: true, reason: 'stopped' };
    }
    const prompt = settings.resumePrompt;
    const sendRes = await sendResumeFn(cid, prompt, { projectId, env });
    if (!sendRes?.ok) {
      item.attempts = Number(item.attempts || 0) + 1;
      item.lastAttemptAt = t;
      item.nextRetryAt = t + MIN_POST_FAIL_RETRY_MS;
      item.status = 'waiting';
      item.statusReason = `发送续聊失败：${sendRes?.error || '未知错误'}`;
      pushHistory({
        conversationId: cid,
        title: item.title || cid.slice(0, 8),
        action: 'send_failed',
        detail: item.statusReason,
      });
      persist();
      return { ok: false, skipped: false, reason: sendRes?.error || 'send_failed' };
    }

    item.status = 'resuming';
    item.statusReason = manual ? '已手动触发续聊，等待确认' : '已自动发送续聊指令，等待确认';
    item.attempts = Number(item.attempts || 0) + 1;
    item.lastAttemptAt = t;
    item.nextCheckAtMs = null;
    pushHistory({
      conversationId: cid,
      title: item.title || cid.slice(0, 8),
      action: manual ? 'manual_resume' : 'auto_resume',
      detail: manual ? '已手动发送续聊指令' : `额度恢复，已自动发送续聊（第 ${item.attempts} 次）`,
    });
    persist();
    return { ok: true, skipped: false, reason: 'sent' };
  }

  async function tick() {
    if (stopped) return;
    if (ticking) {
      dirtyTick = true;
      return;
    }
    ticking = true;
    try {
      const settings = settingsStore.read();
      applyHookEvents();
      await runDbFallbackScan(settings);
      await reconcileResumingItems();

      const waiting = waitingItems();
      const t = now();
      const pollInterval = computeQuotaPollIntervalMs(waiting);
      if (waiting.length > 0 || isUiActive()) {
        if (t - lastQuotaAttemptAt >= pollInterval) {
          await refreshQuota({ force: false });
        }
      }

      if (!settings.enabled || waiting.length === 0) {
        return;
      }

      const readyList = [];
      let statusChanged = false;
      for (const item of waiting) {
        const evalRes = evaluateRecovery(item, lastQuota, settings, now());
        if (item.statusReason !== evalRes.reason || item.nextCheckAtMs !== evalRes.nextCheckAtMs || item.matchedGroup !== evalRes.matchedGroup) {
          item.statusReason = evalRes.reason;
          item.nextCheckAtMs = evalRes.nextCheckAtMs;
          item.matchedGroup = evalRes.matchedGroup;
          statusChanged = true;
        }
        if (evalRes.ready) {
          readyList.push(item);
        }
      }
      if (statusChanged) persist();

      const staggerMs = Math.max(0, Number(settings.staggerSeconds ?? 5)) * 1000;
      let sentCount = 0;
      for (let i = 0; i < readyList.length; i++) {
        if (stopped) break;
        const freshSettings = settingsStore.read();
        if (!freshSettings.enabled) break;
        const currentItem = state.queue[readyList[i].conversationId];
        if (!currentItem || currentItem.status !== 'waiting') continue;
        const res = await executeResumeForItem(currentItem, freshSettings, {
          manual: false,
          beforeSend:
            sentCount > 0 && staggerMs > 0
              ? async () => {
                  await sleepFn(staggerMs);
                }
              : null,
        });
        if (res?.ok) {
          sentCount += 1;
        }
      }
    } finally {
      ticking = false;
      if (dirtyTick && !stopped) {
        dirtyTick = false;
        void tick();
      }
    }
  }

  async function addManual(cid) {
    const cleanId = String(cid || '').trim();
    if (!isValidConversationId(cleanId)) {
      return { ok: false, error: '无效的对话 ID' };
    }
    const convRes = await getConversationFn(cleanId, {
      lsAddr: env.ANTIGRAVITY_LS_ADDRESS,
      csrf: env.ANTIGRAVITY_CSRF_TOKEN,
    });
    const conv = convRes?.ok ? convRes.conversation : null;
    if (conv?.metadata?.parentConversationId) {
      return { ok: false, error: '不支持加入子代理对话' };
    }
    const t = now();
    const exhaustedGroups =
      lastQuota.ok && Array.isArray(lastQuota.groups)
        ? lastQuota.groups.filter((g) => !isGroupRecovered(g)).map((g) => g.displayName)
        : [];
    state.queue[cleanId] = {
      conversationId: cleanId,
      title: conv?.annotations?.title || conv?.state?.summary || cleanId.slice(0, 8),
      modelName: 'auto',
      projectId: conv?.metadata?.projectId || '',
      transcriptPath: resolveTranscriptPath(cleanId),
      errorKind: 'quota_exhausted',
      error: '手动加入等待队列',
      pausedAt: t,
      parsedResetAt: null,
      exhaustedGroups,
      matchedGroup: exhaustedGroups.length > 0 ? exhaustedGroups.join(', ') : null,
      status: 'waiting',
      statusReason: '已手动加入，等待额度恢复',
      attempts: 0,
      lastAttemptAt: 0,
      nextRetryAt: 0,
      nextCheckAtMs: null,
      fingerprint: '',
      source: 'manual',
    };
    pushHistory({
      conversationId: cleanId,
      title: state.queue[cleanId].title,
      action: 'queued_manual',
      detail: '已手动加入等待恢复队列',
    });
    persist();
    void refreshQuota({ force: true }).then(() => tick());
    return { ok: true, item: state.queue[cleanId] };
  }

  function removeItem(cid) {
    const cleanId = String(cid || '').trim();
    const prev = state.queue[cleanId];
    if (!prev) return { ok: false, error: '队列中不存在该对话' };
    if (prev.fingerprint) {
      state.dismissedFingerprints[cleanId] = prev.fingerprint;
    }
    pushHistory({
      conversationId: cleanId,
      title: prev.title || cleanId.slice(0, 8),
      action: 'removed',
      detail: '已从队列手动移除',
    });
    delete state.queue[cleanId];
    persist();
    return { ok: true };
  }

  async function resumeNow(cid) {
    const cleanId = String(cid || '').trim();
    const item = state.queue[cleanId];
    if (!item) return { ok: false, error: '队列中不存在该对话' };
    const settings = settingsStore.read();
    return executeResumeForItem(item, settings, { manual: true });
  }

  function clearHistory() {
    state.history = [];
    persist();
    return { ok: true };
  }

  function getSnapshot(currentConversationId = '') {
    touchUi();
    const items = Object.values(state.queue).sort(
      (a, b) => Number(b.pausedAt || 0) - Number(a.pausedAt || 0),
    );
    return {
      settings: settingsStore.read(),
      queue: items,
      history: state.history || [],
      quota: lastQuota,
      currentConversationId: String(currentConversationId || '').trim() || null,
      watcherInfo: {
        now: now(),
        quotaPausedUntil: quotaPausedUntil > now() ? quotaPausedUntil : 0,
      },
    };
  }

  function start(intervalMs = 3000) {
    if (timer) return;
    stopped = false;
    timer = setInterval(() => {
      void tick();
    }, intervalMs);
    timer.unref?.();
    void tick();
  }

  function stop() {
    stopped = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    tick,
    refreshQuota,
    addManual,
    removeItem,
    resumeNow,
    clearHistory,
    getSnapshot,
    getState: () => state,
  };
}
