import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const BAD_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102,
  103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465,
  512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993,
  995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668,
  6669, 6679, 6697, 10080,
]);

export const MIN_RECOVERY_FRACTION = 0.05;
export const FALLBACK_RETRY_DELAYS_MS = Object.freeze([
  5 * 60_000,
  15 * 60_000,
  30 * 60_000,
  60 * 60_000,
  60 * 60_000,
]);

export const isBadPort = (port) => BAD_PORTS.has(Number(port));

export function loopbackFetch(input, init = {}) {
  const url = new URL(input);
  if (!isBadPort(url.port)) return fetch(input, init);
  return new Promise((resolve, reject) => {
    const { signal } = init;
    const fail = (error) =>
      reject(signal?.aborted ? signal.reason : new TypeError('fetch failed', { cause: error }));
    const req = httpRequest(url, { method: init.method || 'GET', headers: init.headers, signal }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && init.redirect === 'error') {
        res.destroy();
        return fail(new Error('unexpected redirect'));
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', fail);
      res.on('end', () =>
        resolve(
          new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), {
            status,
            headers: res.headers,
          }),
        ),
      );
    });
    req.on('error', fail);
    req.end(init.body);
  });
}

export function sanitizeDiagnostic(value = '') {
  return String(value || '')
    .replace(/https?:\/\/[^\s"'<>]+/g, '<API>')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 400);
}

export function classifyQuotaError(value = '') {
  const text = String(value || '').trim();
  const diagnostic = sanitizeDiagnostic(text);
  if (!text) return { kind: 'none', diagnostic: '' };

  // Explicitly ignore cancellations, context overflows, auth failures, and generic transport errors.
  if (
    /\bcontext cancel(?:ed|led)\b|user cancel(?:led|ed)|cancel(?:led|ed) by user|USER_CANCELED|request was aborted|AbortError/i.test(
      text,
    )
  ) {
    return { kind: 'ignored', diagnostic };
  }
  if (
    /input token count(?:\s*\([^)]*\)|\s+[\d,]+)?\s+exceeds|context\s*(?:window|length|tokens?|limit|size|capacity)?.{0,35}(?:exceed|too long)|maximum context length|prompt (?:is )?too long|max_tokens exceeded/i.test(
      text,
    )
  ) {
    return { kind: 'ignored', diagnostic };
  }
  if (/UNAUTHENTICATED|PERMISSION_DENIED|\b401\b|\b403\b|invalid api key|credentials expired|permission denied/i.test(text)) {
    return { kind: 'ignored', diagnostic };
  }
  if (
    /\b(?:quota\s*(?:exceeded|reached|limit|exhausted|depleted)|out\s+of\s+quota|exhausted.*(?:capacity|quota)|insufficient\s+quota|free\s+tier\s+quota|daily\s+quota|weekly\s+quota|model\s+quota|usage\s+limit\s+reached|limit\s+reached\s+for\s+this)\b/i.test(
      text,
    ) ||
    /resource_exhausted.*(?:quota|capacity|billing)/i.test(text) ||
    /额度.*(?:耗尽|用完|不足|达到上限|已满|超限)|配额.*(?:耗尽|用完|不足|超限)|已达到.*(?:使用|调用)?上限/.test(text)
  ) {
    return { kind: 'quota_exhausted', diagnostic };
  }
  if (
    /rate\s*limit|too\s+many\s+requests|\b429\b|RateLimitError|RESOURCE_EXHAUSTED/i.test(text) ||
    /请求过于频繁|触发限流|速率限制/.test(text)
  ) {
    return { kind: 'rate_limited', diagnostic };
  }
  if (
    /UNAVAILABLE|\b50[234]\b|server overloaded|Bad Gateway|Service Unavailable|\bEOF\b|ECONNRESET|ECONNREFUSED|ENOTFOUND|timed out|ETIMEDOUT/i.test(
      text,
    )
  ) {
    return { kind: 'ignored', diagnostic };
  }
  return { kind: 'ignored', diagnostic };
}

export function parseResetTimeFromError(text = '', nowMs = Date.now()) {
  const raw = String(text || '');
  if (!raw) return null;

  // 1. Explicit ISO 8601 timestamp (e.g. 2026-12-21T18:30:00Z).
  const isoMatch = raw.match(/\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))\b/);
  if (isoMatch) {
    const ms = Date.parse(isoMatch[1]);
    if (Number.isFinite(ms) && ms > nowMs - 5_000 && ms < nowMs + 14 * 86_400_000) {
      return ms;
    }
  }

  // 2. Relative English duration (e.g. "after 2h 15m 30s", "in 45m", "retry in 30s").
  const relEn = raw.match(
    /(?:reset[s]?\s+(?:in|after)|retry\s+(?:in|after)|retry[- ]after|try\s+again\s+in|wait)\s*[:=]?\s*((?:\d+(?:\.\d+)?\s*(?:d|day|days|h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)\s*,?\s*(?:and\s+)?)+)/i,
  );
  if (relEn) {
    const totalMs = parseDurationChunk(relEn[1]);
    if (totalMs > 0) return nowMs + totalMs;
  }

  // 3. Relative Chinese duration (e.g. "2小时15分钟后重置", "约30分钟后").
  const relZh = raw.match(
    /((?:\d+(?:\.\d+)?\s*(?:天|小时|时|分钟|分|秒(?:钟)?)\s*)+)(?:后|之后)?/,
  );
  if (relZh && /重置|恢复|重试|可用|解封|等待/.test(raw)) {
    const totalMs = parseDurationChunk(relZh[1]);
    if (totalMs > 0) return nowMs + totalMs;
  }

  // 4. Bare "after Xh Ym" / "in Xh Ym".
  const bareEn = raw.match(/\b(?:after|in)\s+(\d+\s*(?:h|hr|hours?|m|min|minutes?|s|sec|seconds?)(?:\s*\d+\s*(?:m|min|minutes?|s|sec|seconds?))*)/i);
  if (bareEn) {
    const totalMs = parseDurationChunk(bareEn[1]);
    if (totalMs > 0) return nowMs + totalMs;
  }

  return null;
}

function parseDurationChunk(chunk) {
  let totalSec = 0;
  const re = /(\d+(?:\.\d+)?)\s*(d|days?|h|hrs?|hours?|m|mins?|minutes?|s|secs?|seconds?|天|小时|时|分钟|分|秒钟|秒)/gi;
  let m;
  while ((m = re.exec(chunk)) !== null) {
    const val = Number(m[1]);
    if (!Number.isFinite(val) || val < 0) continue;
    const u = m[2].toLowerCase();
    if (u === 'd' || u === 'day' || u === 'days' || u === '天') totalSec += val * 86400;
    else if (u.startsWith('h') || u === '小时' || u === '时') totalSec += val * 3600;
    else if (u.startsWith('m') || u === '分钟' || u === '分') totalSec += val * 60;
    else totalSec += val;
  }
  return totalSec > 0 && totalSec <= 14 * 86400 ? Math.round(totalSec * 1000) : 0;
}

function parseResetMs(value) {
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) && ms > 0 && ms < 4e12 ? ms : null;
  }
  if (value && typeof value === 'object') {
    const sec = Number(value.seconds);
    const nanos = Number(value.nanos || 0);
    if (Number.isFinite(sec) && sec > 0) {
      const ms = sec * 1000 + (Number.isFinite(nanos) ? nanos / 1e6 : 0);
      return ms > 0 && ms < 4e12 ? ms : null;
    }
  }
  return null;
}

export function normalizeQuotaGroups(rawData) {
  const groups = rawData?.response?.groups ?? rawData?.groups;
  if (!Array.isArray(groups)) return [];
  const out = [];
  for (const g of groups) {
    const displayName = String(g?.displayName || '').trim();
    const description = String(g?.description || '').trim();
    if (!displayName || !Array.isArray(g?.buckets)) continue;
    const descMatch = description.match(/models within this group:\s*([^\n.]+)/i);
    const modelsInGroup = descMatch ? descMatch[1].trim().toLowerCase() : '';
    const buckets = [];
    for (const b of g.buckets) {
      const windowName = String(b?.window || '').trim().toLowerCase();
      if (!windowName) continue;
      const fraction =
        b?.remaining?.case === 'remainingFraction' ? b.remaining.value : b?.remainingFraction;
      if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
      buckets.push({
        window: windowName,
        displayName: String(b?.displayName || windowName).trim(),
        remainingFraction: fraction,
        resetTimeMs: parseResetMs(b?.resetTime),
      });
    }
    if (buckets.length > 0) {
      out.push({ displayName, description, modelsInGroup, buckets });
    }
  }
  return out;
}

export async function fetchQuotaSummary({
  lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS,
  csrf = process.env.ANTIGRAVITY_CSRF_TOKEN,
  fetchImpl = loopbackFetch,
  timeoutMs = 5000,
} = {}) {
  if (!lsAddr || !csrf) {
    return { ok: false, kind: 'transient', groups: [], status: 0, error: 'Missing LS address or CSRF token' };
  }
  try {
    const res = await fetchImpl(
      `http://${lsAddr}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-codeium-csrf-token': csrf,
        },
        body: '{}',
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!res.ok) {
      const kind = res.status === 403 || res.status === 429 ? 'rate_limited' : 'transient';
      return { ok: false, kind, groups: [], status: res.status, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const groups = normalizeQuotaGroups(data);
    return { ok: true, kind: 'ok', groups, status: res.status, error: null };
  } catch (err) {
    return {
      ok: false,
      kind: 'transient',
      groups: [],
      status: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function extractModelTokens(modelName = '') {
  const lower = String(modelName || '').trim().toLowerCase();
  if (!lower || lower === 'auto') return [];
  const tokens = new Set();
  const parenMatch = lower.match(/\(([^)]+)\)/);
  const cleaned = lower.replace(/[()_/\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const elementFamilies = ['neon', 'carbon', 'hydrogen', 'helium', 'argon', 'claude', 'sonnet', 'opus', 'haiku', 'gpt', 'o3', 'o4', 'flash', 'pro', 'gemini'];
  for (const fam of elementFamilies) {
    if (cleaned.includes(fam)) tokens.add(fam);
  }
  if (parenMatch) {
    for (const part of parenMatch[1].split(/[\s,/_-]+/)) {
      if (part.length >= 2) tokens.add(part);
    }
  }
  // Prefer specific family names over generic "gemini" / "pro" / "orchestrator".
  const specific = [...tokens].filter((t) => !['gemini', 'pro', 'flash'].includes(t));
  return specific.length > 0 ? specific : [...tokens];
}

export function matchQuotaGroup(modelName, groups = [], fallbackGroupNames = []) {
  if (!Array.isArray(groups) || groups.length === 0) return [];

  const tokens = extractModelTokens(modelName);
  if (tokens.length > 0) {
    // Pass 1: match specific element/vendor tokens against group displayName or modelsInGroup.
    const scored = groups
      .map((g) => {
        const nameHay = g.displayName.toLowerCase();
        const descHay = `${g.modelsInGroup} ${g.description.toLowerCase()}`;
        let score = 0;
        for (const t of tokens) {
          if (nameHay.includes(t)) score += 3;
          else if (descHay.includes(t)) score += 2;
        }
        return { g, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length > 0) {
      const topScore = scored[0].score;
      return scored.filter((x) => x.score === topScore).map((x) => x.g);
    }
  }

  // Pass 2: use exhausted group snapshot captured when the conversation paused.
  if (Array.isArray(fallbackGroupNames) && fallbackGroupNames.length > 0) {
    const wanted = new Set(fallbackGroupNames.map((n) => String(n).toLowerCase()));
    const bySnap = groups.filter((g) => wanted.has(g.displayName.toLowerCase()));
    if (bySnap.length > 0) return bySnap;
  }

  // Pass 3: if exactly one group is currently exhausted, infer it.
  const exhausted = groups.filter((g) => g.buckets.some((b) => b.remainingFraction <= 0.01));
  if (exhausted.length === 1) return exhausted;

  return [];
}

export function isGroupRecovered(group, minFraction = MIN_RECOVERY_FRACTION) {
  if (!group || !Array.isArray(group.buckets) || group.buckets.length === 0) return false;
  return group.buckets.every((b) => Number.isFinite(b.remainingFraction) && b.remainingFraction >= minFraction);
}

export function evaluateRecovery(item, quotaSnapshot, settings = {}, nowMs = Date.now()) {
  const bufferMs = Math.max(0, Number(settings.resetBufferSeconds ?? 15)) * 1000;
  const rateLimitCooldownMs = Math.max(30, Number(settings.rateLimitCooldownSeconds ?? 120)) * 1000;
  const isRateLimit = item?.errorKind === 'rate_limited';

  // Enforce explicit earliest retry / post-failure cooldown first.
  const minEligibleAt = Math.max(
    Number(item?.nextRetryAt || 0),
    isRateLimit ? Number(item?.pausedAt || 0) + rateLimitCooldownMs : 0,
  );
  if (minEligibleAt > nowMs) {
    return {
      ready: false,
      reason: isRateLimit ? '限流冷却中' : '等待重试冷却',
      nextCheckAtMs: minEligibleAt,
      matchedGroup: item?.matchedGroup || null,
    };
  }

  const groups = quotaSnapshot?.ok && Array.isArray(quotaSnapshot.groups) ? quotaSnapshot.groups : [];
  if (groups.length > 0) {
    const matched = matchQuotaGroup(item?.modelName, groups, item?.exhaustedGroups || []);
    if (matched.length > 0) {
      const label = matched.map((g) => g.displayName).join(', ');
      const blockingBuckets = [];
      for (const g of matched) {
        for (const b of g.buckets) {
          if (b.remainingFraction < MIN_RECOVERY_FRACTION) {
            blockingBuckets.push({ group: g.displayName, bucket: b });
          }
        }
      }
      if (blockingBuckets.length === 0) {
        // Also respect an explicit parsed reset timestamp from error if it is still very soon.
        const parsedReset = Number(item?.parsedResetAt || 0);
        if (parsedReset > 0 && parsedReset + bufferMs > nowMs && isRateLimit) {
          return {
            ready: false,
            reason: `等待限流重置缓冲`,
            nextCheckAtMs: parsedReset + bufferMs,
            matchedGroup: label,
          };
        }
        return {
          ready: true,
          reason: `配额池 ${label} 已恢复`,
          nextCheckAtMs: null,
          matchedGroup: label,
        };
      }

      // Need ALL blocking buckets (e.g. both 5h and weekly) to reset.
      let latestBlockingResetMs = 0;
      for (const entry of blockingBuckets) {
        if (entry.bucket.resetTimeMs && entry.bucket.resetTimeMs > latestBlockingResetMs) {
          latestBlockingResetMs = entry.bucket.resetTimeMs;
        }
      }
      const blockingDesc = blockingBuckets
        .map((x) => `${x.group} ${x.bucket.window}:${Math.round(x.bucket.remainingFraction * 100)}%`)
        .join(' / ');
      const nextCheck = latestBlockingResetMs > nowMs ? latestBlockingResetMs + bufferMs : nowMs + 60_000;
      return {
        ready: false,
        reason: `等待 ${blockingDesc} 恢复`,
        nextCheckAtMs: nextCheck,
        matchedGroup: label,
      };
    }

    // No single group matched; if any group is exhausted, stay conservative and wait until all exhausted groups recover.
    const exhausted = groups.filter((g) => !isGroupRecovered(g));
    if (exhausted.length > 0 && !isRateLimit) {
      let latestReset = 0;
      for (const g of exhausted) {
        for (const b of g.buckets) {
          if (b.remainingFraction < MIN_RECOVERY_FRACTION && b.resetTimeMs && b.resetTimeMs > latestReset) {
            latestReset = b.resetTimeMs;
          }
        }
      }
      return {
        ready: false,
        reason: `等待受限配额池恢复 (${exhausted.map((g) => g.displayName).join(', ')})`,
        nextCheckAtMs: latestReset > nowMs ? latestReset + bufferMs : nowMs + 60_000,
        matchedGroup: exhausted.map((g) => g.displayName).join(', '),
      };
    }
  }

  // Fallback when quota summary is empty/unavailable (e.g. Workspace / PAYG / transient LS error).
  const parsedReset = Number(item?.parsedResetAt || 0);
  if (parsedReset > 0) {
    const target = parsedReset + bufferMs;
    if (nowMs >= target) {
      return {
        ready: true,
        reason: '已到达错误信息中的重置时间，准备重试续聊',
        nextCheckAtMs: null,
        matchedGroup: item?.matchedGroup || null,
      };
    }
    return {
      ready: false,
      reason: '等待错误信息中的重置时间',
      nextCheckAtMs: target,
      matchedGroup: item?.matchedGroup || null,
    };
  }

  // Exponential backoff fallback when neither quota summary nor reset timestamp exists.
  const attemptIdx = Math.min(Number(item?.attempts || 0), FALLBACK_RETRY_DELAYS_MS.length - 1);
  const delayMs = isRateLimit ? rateLimitCooldownMs : FALLBACK_RETRY_DELAYS_MS[attemptIdx];
  const anchorMs = Math.max(Number(item?.lastAttemptAt || 0), Number(item?.pausedAt || 0));
  const target = anchorMs + delayMs;
  if (nowMs >= target) {
    return {
      ready: true,
      reason: '无实时配额摘要，到达定时重试窗口',
      nextCheckAtMs: null,
      matchedGroup: item?.matchedGroup || null,
    };
  }
  return {
    ready: false,
    reason: '无实时配额摘要，等待定时重试',
    nextCheckAtMs: target,
    matchedGroup: item?.matchedGroup || null,
  };
}

export function extractModelFromTranscriptTail(transcriptPath, maxBytes = 131_072) {
  if (!transcriptPath || !existsSync(transcriptPath)) return '';
  let fd;
  try {
    const st = statSync(transcriptPath);
    if (!st.isFile() || st.size <= 0) return '';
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
      try {
        const obj = JSON.parse(line);
        if (typeof obj?.model === 'string' && obj.model.trim() && obj.model.trim() !== 'auto') {
          return obj.model.trim();
        }
      } catch {}
    }
  } catch {
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
  return '';
}

function unescapePbtxtString(raw) {
  return String(raw || '')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .trim();
}

export function extractTitleFromAnnotation(conversationId, artifactDir = '') {
  if (!conversationId) return '';
  const candidates = [];
  if (artifactDir) {
    candidates.push(join(dirname(dirname(artifactDir)), 'annotations', `${conversationId}.pbtxt`));
  }
  const home = homedir();
  for (const product of ['antigravity', 'antigravity-cli', 'antigravity-ide']) {
    candidates.push(join(home, '.gemini', product, 'annotations', `${conversationId}.pbtxt`));
  }
  for (const file of candidates) {
    try {
      if (!existsSync(file)) continue;
      const text = readFileSync(file, 'utf8');
      const m = text.match(/(?:^|\n)\s*title\s*:\s*"((?:\\.|[^"\\])*)"/);
      if (m) return unescapePbtxtString(m[1]);
    } catch {}
  }
  return '';
}

// --- Lightweight protobuf helpers for read-only conversation DB fallback scan ---

function readVarint(buf, offset) {
  let val = 0n;
  let shift = 0n;
  let i = offset;
  while (i < buf.length && i - offset < 10) {
    const b = buf[i++];
    if (i - offset === 10 && b > 1) throw new RangeError('Invalid varint');
    val |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [Number(val), i];
    shift += 7n;
  }
  throw new RangeError('Truncated varint');
}

function parsePbMap(buf) {
  const fields = new Map();
  let i = 0;
  while (i < buf.length) {
    try {
      const [tag, nextI] = readVarint(buf, i);
      i = nextI;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (!fields.has(fn)) fields.set(fn, []);
      if (wt === 0) {
        const [val, nI] = readVarint(buf, i);
        i = nI;
        fields.get(fn).push(val);
      } else if (wt === 2) {
        const [len, nI] = readVarint(buf, i);
        i = nI;
        if (len < 0 || i + len > buf.length) break;
        fields.get(fn).push(buf.subarray(i, i + len));
        i += len;
      } else if (wt === 5) {
        fields.get(fn).push(buf.subarray(i, i + 4));
        i += 4;
      } else if (wt === 1) {
        fields.get(fn).push(buf.subarray(i, i + 8));
        i += 8;
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  return fields;
}

function extractStepEpochMs(metaBuf) {
  if (!metaBuf) return 0;
  const fields = parsePbMap(Buffer.from(metaBuf));
  const stamp = fields.get(8)?.[0] || fields.get(7)?.[0] || fields.get(1)?.[0];
  if (!stamp) return 0;
  const ts = parsePbMap(stamp);
  const sec = ts.get(1)?.[0] || 0;
  const nanos = ts.get(2)?.[0] || 0;
  return sec > 0 ? sec * 1000 + nanos / 1e6 : 0;
}

let cachedDatabaseSync = undefined;
async function loadDatabaseSync() {
  if (cachedDatabaseSync !== undefined) return cachedDatabaseSync;
  try {
    const mod = await import('node:sqlite');
    cachedDatabaseSync = mod.DatabaseSync || null;
  } catch {
    cachedDatabaseSync = null;
  }
  return cachedDatabaseSync;
}

export async function inspectConversationDbForQuotaPause(dbPath) {
  if (!dbPath || !existsSync(dbPath)) return null;
  const DatabaseSync = await loadDatabaseSync();
  if (!DatabaseSync) return null;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const genRow = db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx DESC LIMIT 1').get();
    if (!genRow?.data) return null;

    const top = parsePbMap(Buffer.from(genRow.data));
    if (!top.has(1)) return null;
    const stepIndices = [];
    for (const val of top.get(2) || []) {
      if (typeof val === 'number') stepIndices.push(val);
      else {
        let offset = 0;
        while (offset < val.length) {
          const [sIdx, next] = readVarint(val, offset);
          stepIndices.push(sIdx);
          offset = next;
        }
      }
    }
    const m1 = parsePbMap(top.get(1)[0]);
    const lastRetry = m1.get(17)?.at(-1);
    const retryErrBuf = lastRetry ? parsePbMap(lastRetry).get(3)?.[0] : null;
    const rawErr = Buffer.isBuffer(retryErrBuf) ? retryErrBuf.toString('utf8') : '';
    const classified = classifyQuotaError(rawErr);
    if (classified.kind !== 'quota_exhausted' && classified.kind !== 'rate_limited') {
      return null;
    }

    const lastGenStepIdx = stepIndices.length > 0 ? Math.max(...stepIndices) : -1;
    const lastUserStep = db
      .prepare('SELECT idx FROM steps WHERE step_type = 14 ORDER BY idx DESC LIMIT 1')
      .get();
    if (lastUserStep && lastGenStepIdx >= 0 && lastUserStep.idx > lastGenStepIdx) {
      return null;
    }

    const subsequentSuccess =
      lastGenStepIdx >= 0
        ? db
            .prepare(
              'SELECT idx FROM steps WHERE idx > ? AND step_type = 15 AND status IN (3, 8) LIMIT 1',
            )
            .get(lastGenStepIdx)
        : null;
    if (subsequentSuccess) return null;

    const latestStepRow = db
      .prepare('SELECT idx, metadata FROM steps ORDER BY idx DESC LIMIT 1')
      .get();
    const pausedAt = extractStepEpochMs(latestStepRow?.metadata) || Date.now();
    const modelName = Buffer.isBuffer(m1.get(21)?.[0])
      ? m1.get(21)[0].toString('utf8').trim()
      : '';
    const fingerprint = `${genRow.idx}:${lastGenStepIdx}`;
    return {
      fingerprint,
      modelName,
      errorKind: classified.kind,
      error: classified.diagnostic,
      pausedAt,
    };
  } catch {
    return null;
  } finally {
    try {
      db?.close?.();
    } catch {}
  }
}
