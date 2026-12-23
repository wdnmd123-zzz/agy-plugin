import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  classifyQuotaError,
  evaluateRecovery,
  matchQuotaGroup,
  parseResetTimeFromError,
} from '../lib/quota.mjs';
import { buildAgentApiSendArgs, createResumeCoordinator } from '../lib/resume.mjs';
import {
  createSettingsStore,
  createStateStore,
  enqueueHookEvent,
  getDataPaths,
} from '../lib/store.mjs';
import { createCodeReloadWatcher } from '../sidecars/watcher/server.mjs';

const PLUGIN_ROOT = resolve(import.meta.dirname, '..');
const HOOK_SCRIPT = join(PLUGIN_ROOT, 'hooks', 'lifecycle.mjs');

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'qar-test-'));
}

test('classifyQuotaError identifies quota/rate errors and ignores unrelated ones', () => {
  assert.equal(classifyQuotaError('RESOURCE_EXHAUSTED: quota exceeded for model').kind, 'quota_exhausted');
  assert.equal(classifyQuotaError('You have reached your weekly quota limit').kind, 'quota_exhausted');
  assert.equal(classifyQuotaError('当前模型额度已耗尽，请稍后再试').kind, 'quota_exhausted');
  assert.equal(classifyQuotaError('HTTP 429 Too Many Requests rate limit').kind, 'rate_limited');
  assert.equal(classifyQuotaError('请求过于频繁，触发限流').kind, 'rate_limited');

  assert.equal(classifyQuotaError('USER_CANCELED: aborted by user').kind, 'ignored');
  assert.equal(classifyQuotaError('input token count exceeds maximum context length').kind, 'ignored');
  assert.equal(classifyQuotaError('UNAUTHENTICATED: 401 invalid api key').kind, 'ignored');
  assert.equal(classifyQuotaError('503 Service Unavailable ECONNRESET').kind, 'ignored');
  assert.equal(classifyQuotaError('').kind, 'none');
});

test('parseResetTimeFromError parses ISO, English relative, and Chinese relative durations', () => {
  const base = Date.parse('2026-12-21T16:00:00Z');
  assert.equal(
    parseResetTimeFromError('Quota resets at 2026-12-21T18:30:00Z', base),
    Date.parse('2026-12-21T18:30:00Z'),
  );
  assert.equal(
    parseResetTimeFromError('Quota exhausted, resets after 2h 15m', base),
    base + (2 * 3600 + 15 * 60) * 1000,
  );
  assert.equal(parseResetTimeFromError('429 retry in 45s', base), base + 45 * 1000);
  assert.equal(
    parseResetTimeFromError('额度将在1小时30分钟后重置', base),
    base + 90 * 60 * 1000,
  );
  assert.equal(parseResetTimeFromError('No timestamp here', base), null);
});

test('matchQuotaGroup matches orchestrator, vendor names, and single exhausted fallback', () => {
  const groups = [
    {
      displayName: 'Gemini 4 Neon / Carbon',
      description: 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon',
      modelsInGroup: 'gemini 4 neon, gemini 4 carbon',
      buckets: [{ window: '5h', remainingFraction: 0, resetTimeMs: null }],
    },
    {
      displayName: 'Claude',
      description: 'Models within this group: Claude Sonnet, Claude Opus',
      modelsInGroup: 'claude sonnet, claude opus',
      buckets: [{ window: '5h', remainingFraction: 0.8, resetTimeMs: null }],
    },
  ];
  assert.equal(matchQuotaGroup('Orchestrator (Neon)', groups)[0].displayName, 'Gemini 4 Neon / Carbon');
  assert.equal(matchQuotaGroup('gemini-pro-orchestrator-neon', groups)[0].displayName, 'Gemini 4 Neon / Carbon');
  assert.equal(matchQuotaGroup('claude-sonnet-4', groups)[0].displayName, 'Claude');
  assert.equal(matchQuotaGroup('auto', groups)[0].displayName, 'Gemini 4 Neon / Carbon');
});

test('evaluateRecovery requires ALL buckets (5h and weekly) recovered and enforces cooldown/fallback', () => {
  const now = Date.parse('2026-12-21T16:00:00Z');
  const item = {
    conversationId: 'conv-12345678',
    modelName: 'Orchestrator (Neon)',
    errorKind: 'quota_exhausted',
    pausedAt: now - 300_000,
    attempts: 0,
    lastAttemptAt: 0,
    nextRetryAt: 0,
  };

  // 5h is 100%, but weekly is 0% -> MUST NOT resume!
  const blockedByWeekly = {
    ok: true,
    groups: [
      {
        displayName: 'Gemini 4 Neon',
        description: '',
        modelsInGroup: 'gemini 4 neon',
        buckets: [
          { window: '5h', remainingFraction: 1, resetTimeMs: now + 3600_000 },
          { window: 'weekly', remainingFraction: 0, resetTimeMs: now + 86_400_000 },
        ],
      },
    ],
  };
  const r1 = evaluateRecovery(item, blockedByWeekly, { resetBufferSeconds: 15 }, now);
  assert.equal(r1.ready, false);
  assert.match(r1.reason, /weekly/);

  // Both buckets >= 5% -> ready!
  const recovered = {
    ok: true,
    groups: [
      {
        displayName: 'Gemini 4 Neon',
        description: '',
        modelsInGroup: 'gemini 4 neon',
        buckets: [
          { window: '5h', remainingFraction: 0.9, resetTimeMs: now + 3600_000 },
          { window: 'weekly', remainingFraction: 0.25, resetTimeMs: now + 86_400_000 },
        ],
      },
    ],
  };
  assert.equal(evaluateRecovery(item, recovered, { resetBufferSeconds: 15 }, now).ready, true);

  // rate_limited cooldown enforced even if quota summary is healthy.
  const rlItem = { ...item, errorKind: 'rate_limited', pausedAt: now - 30_000 };
  assert.equal(
    evaluateRecovery(rlItem, recovered, { rateLimitCooldownSeconds: 120 }, now).ready,
    false,
  );
  const rlExpired = { ...item, errorKind: 'rate_limited', pausedAt: now - 130_000 };
  assert.equal(
    evaluateRecovery(rlExpired, recovered, { rateLimitCooldownSeconds: 120 }, now).ready,
    true,
  );

  // Empty quota summary uses parsedResetAt + buffer.
  const noQuota = { ok: true, groups: [] };
  const withReset = { ...item, parsedResetAt: now + 60_000 };
  assert.equal(evaluateRecovery(withReset, noQuota, { resetBufferSeconds: 15 }, now).ready, false);
  assert.equal(
    evaluateRecovery(withReset, noQuota, { resetBufferSeconds: 15 }, now + 76_000).ready,
    true,
  );

  // Empty quota summary without parsedResetAt uses exponential backoff (5m first).
  assert.equal(evaluateRecovery(item, noQuota, {}, now).ready, true);
  assert.equal(evaluateRecovery({ ...item, pausedAt: now - 60_000 }, noQuota, {}, now).ready, false);
});

test('buildAgentApiSendArgs uses multi-call binary form and strips leading dashes from prompt', () => {
  const withExe = buildAgentApiSendArgs('conv-12345678', '--unsafe prompt', {
    ANTIGRAVITY_AGENTAPI_EXE: 'C:\\bin\\antigravity.exe',
  });
  assert.equal(withExe.file, 'C:\\bin\\antigravity.exe');
  assert.deepEqual(withExe.args, [
    'agentapi',
    'send-message',
    '--as-user',
    'conv-12345678',
    'unsafe prompt',
  ]);
  const noExe = buildAgentApiSendArgs('conv-12345678', '继续', {});
  assert.equal(noExe.file, 'agentapi');
  assert.deepEqual(noExe.args, ['send-message', '--as-user', 'conv-12345678', '继续']);
});

test('hooks/lifecycle.mjs emits right events and stays fail-open', () => {
  const dir = makeTempDir();
  try {
    const runHook = (payload, extraEnv = {}) => {
      const env = {
        ...process.env,
        ANTIGRAVITY_ROOT_CONVERSATION_ID: '',
        ANTIGRAVITY_PROJECT_ID: '',
        QUOTA_AUTO_RESUME_DATA_DIR: dir,
        ...extraEnv,
      };
      const res = spawnSync(process.execPath, [HOOK_SCRIPT], {
        input: JSON.stringify(payload),
        encoding: 'utf8',
        env,
      });
      assert.equal(res.status, 0);
      assert.equal(res.stdout, '{}');
    };
    const readEvents = () => {
      const ed = join(dir, 'events');
      try {
        return readdirSync(ed)
          .filter((f) => f.endsWith('.json'))
          .sort()
          .map((f) => JSON.parse(readFileSync(join(ed, f), 'utf8')));
      } catch {
        return [];
      }
    };

    // Context overflow -> no event.
    runHook({
      hookEventName: 'Stop',
      conversationId: 'conv-overflow-1',
      terminationReason: 'ERROR',
      error: 'prompt exceeds maximum context length',
    });
    assert.equal(readEvents().length, 0);

    // Subagent -> no event.
    runHook(
      {
        hookEventName: 'Stop',
        conversationId: 'conv-sub-12345',
        terminationReason: 'ERROR',
        error: 'RESOURCE_EXHAUSTED: quota exceeded',
      },
      { ANTIGRAVITY_ROOT_CONVERSATION_ID: 'conv-root-12345' },
    );
    assert.equal(readEvents().length, 0);

    // Quota error -> quota_paused event with projectId.
    runHook(
      {
        hookEventName: 'Stop',
        conversationId: 'conv-main-12345',
        terminationReason: 'ERROR',
        error: 'RESOURCE_EXHAUSTED: weekly quota exhausted, resets after 2h',
        modelName: 'Orchestrator (Neon)',
      },
      { ANTIGRAVITY_ROOT_CONVERSATION_ID: 'conv-main-12345', ANTIGRAVITY_PROJECT_ID: 'proj-abc' },
    );

    // USER_CANCELED -> user_canceled event.
    runHook({
      hookEventName: 'Stop',
      conversationId: 'conv-main-12345',
      terminationReason: 'USER_CANCELED',
    });

    // PreInvocation invocationNum 0 -> turn_started; invocationNum 1 -> ignored.
    runHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-main-12345',
      invocationNum: 0,
    });
    runHook({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-main-12345',
      invocationNum: 1,
    });

    const events = readEvents();
    assert.deepEqual(
      events.map((e) => e.type),
      ['quota_paused', 'user_canceled', 'turn_started'],
    );
    assert.equal(events[0].projectId, 'proj-abc');
    assert.equal(events[0].modelName, 'Orchestrator (Neon)');
    assert.ok(events[0].parsedResetAt > Date.now());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ResumeCoordinator queues, waits, staggers recovery, guards state, and respects retries/cancels', async () => {
  const dir = makeTempDir();
  try {
    const paths = getDataPaths(dir);
    const settingsStore = createSettingsStore(paths.settingsFile);
    settingsStore.write({ enabled: true, enableDbFallback: false, staggerSeconds: 2, maxRetries: 2 });
    const stateStore = createStateStore(paths.stateFile);

    let clock = Date.parse('2026-12-21T16:00:00Z');
    let quotaFraction = 0;
    const sent = [];
    const sleeps = [];
    const convStates = {
      'conv-aaa-1111': { annotations: { title: 'Task A' }, metadata: { projectId: 'proj-a' }, state: { runState: 'RUN_STATE_IDLE' } },
      'conv-bbb-2222': { annotations: { title: 'Task B' }, metadata: { projectId: 'proj-b' }, state: { runState: 'RUN_STATE_IDLE' } },
      'conv-run-3333': { annotations: { title: 'Running' }, metadata: { projectId: 'proj-r' }, state: { runState: 'RUN_STATE_RUNNING' } },
      'conv-arc-4444': { annotations: { title: 'Archived', archived: true }, metadata: { projectId: 'proj-x' }, state: { runState: 'RUN_STATE_IDLE' } },
      'conv-max-5555': { annotations: { title: 'MaxRetry' }, metadata: { projectId: 'proj-m' }, state: { runState: 'RUN_STATE_IDLE' } },
    };

    const coordinator = createResumeCoordinator({
      settingsStore,
      stateStore,
      eventsDir: paths.eventsDir,
      fetchQuotaFn: async () => ({
        ok: true,
        kind: 'ok',
        groups: [
          {
            displayName: 'Gemini 4 Neon',
            description: '',
            modelsInGroup: 'gemini 4 neon',
            buckets: [{ window: '5h', remainingFraction: quotaFraction, resetTimeMs: clock + 60_000 }],
          },
        ],
      }),
      getConversationFn: async (cid) => ({ ok: true, notFound: false, conversation: convStates[cid] }),
      sendResumeFn: async (cid, prompt, opts) => {
        sent.push({ cid, prompt, projectId: opts.projectId });
        return { ok: true };
      },
      now: () => clock,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    });

    // Enqueue 4 paused conversations.
    for (const cid of ['conv-aaa-1111', 'conv-bbb-2222', 'conv-run-3333', 'conv-arc-4444']) {
      enqueueHookEvent(
        {
          type: 'quota_paused',
          conversationId: cid,
          modelName: 'Orchestrator (Neon)',
          errorKind: 'quota_exhausted',
          error: 'quota exhausted',
          pausedAt: clock,
          at: clock,
        },
        paths.eventsDir,
      );
    }

    // While quota is 0%, nothing should be sent.
    await coordinator.tick();
    assert.equal(sent.length, 0);
    assert.equal(Object.keys(coordinator.getState().queue).length, 4);

    // Recover quota -> A and B resume with stagger; running & archived are skipped.
    clock += 90_000;
    quotaFraction = 1;
    await coordinator.tick();
    assert.deepEqual(
      sent.map((x) => ({ cid: x.cid, projectId: x.projectId })),
      [
        { cid: 'conv-aaa-1111', projectId: 'proj-a' },
        { cid: 'conv-bbb-2222', projectId: 'proj-b' },
      ],
    );
    assert.deepEqual(sleeps, [2000]);
    assert.equal(coordinator.getState().queue['conv-run-3333'], undefined);
    assert.equal(coordinator.getState().queue['conv-arc-4444'], undefined);
    assert.equal(coordinator.getState().queue['conv-aaa-1111'].status, 'resuming');

    // Re-check turn_completed removes resuming item.
    enqueueHookEvent({ type: 'turn_completed', conversationId: 'conv-aaa-1111', at: clock + 5000 }, paths.eventsDir);
    await coordinator.tick();
    assert.equal(coordinator.getState().queue['conv-aaa-1111'], undefined);

    // Test maxRetries stops automatic resume.
    enqueueHookEvent(
      {
        type: 'quota_paused',
        conversationId: 'conv-max-5555',
        modelName: 'Orchestrator (Neon)',
        errorKind: 'quota_exhausted',
        error: 'quota exhausted',
        pausedAt: clock,
        at: clock,
      },
      paths.eventsDir,
    );
    await coordinator.tick();
    // Simulate re-pause twice to hit maxRetries=2.
    enqueueHookEvent({ type: 'quota_paused', conversationId: 'conv-max-5555', modelName: 'Orchestrator (Neon)', errorKind: 'quota_exhausted', pausedAt: clock + 10_000, at: clock + 10_000 }, paths.eventsDir);
    clock += 120_000;
    await coordinator.tick();
    enqueueHookEvent({ type: 'quota_paused', conversationId: 'conv-max-5555', modelName: 'Orchestrator (Neon)', errorKind: 'quota_exhausted', pausedAt: clock + 10_000, at: clock + 10_000 }, paths.eventsDir);
    clock += 120_000;
    await coordinator.tick();
    assert.equal(coordinator.getState().queue['conv-max-5555'], undefined);

    // Test user_canceled & turn_started remove waiting items.
    enqueueHookEvent({ type: 'quota_paused', conversationId: 'conv-aaa-1111', modelName: 'Orchestrator (Neon)', errorKind: 'quota_exhausted', pausedAt: clock, at: clock }, paths.eventsDir);
    quotaFraction = 0;
    await coordinator.refreshQuota({ force: true });
    await coordinator.tick();
    assert.ok(coordinator.getState().queue['conv-aaa-1111']);
    enqueueHookEvent({ type: 'turn_started', conversationId: 'conv-aaa-1111', at: clock + 1000 }, paths.eventsDir);
    await coordinator.tick();
    assert.equal(coordinator.getState().queue['conv-aaa-1111'], undefined);

    // Verify transcript guard (hasUserActivityAfter path) via a fresh item.
    const tp = join(dir, 'transcript.jsonl');
    writeFileSync(
      tp,
      JSON.stringify({ type: 'USER_INPUT', created_at: new Date(clock + 60_000).toISOString() }) + '\n',
      'utf8',
    );
    const beforeCount = sent.length;
    enqueueHookEvent(
      {
        type: 'quota_paused',
        conversationId: 'conv-bbb-2222',
        modelName: 'Orchestrator (Neon)',
        transcriptPath: tp,
        errorKind: 'quota_exhausted',
        pausedAt: clock,
        at: clock,
      },
      paths.eventsDir,
    );
    quotaFraction = 1;
    await coordinator.refreshQuota({ force: true });
    await coordinator.tick();
    assert.equal(sent.length, beforeCount);
    assert.equal(coordinator.getState().queue['conv-bbb-2222'], undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createCodeReloadWatcher ignores atime, same content, and non-matching files but triggers on real edits', async () => {
  const dir = makeTempDir();
  const targetMjs = join(dir, 'sample.mjs');
  const targetJson = join(dir, 'meta.json');
  const ignoredTxt = join(dir, 'note.txt');
  writeFileSync(targetMjs, 'export const v = 1;\n', 'utf8');
  writeFileSync(targetJson, '{"v":1}\n', 'utf8');
  writeFileSync(ignoredTxt, 'hello\n', 'utf8');

  let reloads = 0;
  const watcher = createCodeReloadWatcher(dir, () => {
    reloads += 1;
  }, { delayMs: 60 });

  try {
    // Wait briefly for watcher init.
    await new Promise((r) => setTimeout(r, 80));

    // Only change atime (keep mtime unchanged).
    const now = new Date();
    const past = new Date(now.getTime() - 10_000);
    utimesSync(targetMjs, past, new Date(readFileSync(targetMjs) && Date.now() - 5000));
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(watcher.checkNow(), false);
    assert.equal(reloads, 0);

    // Rewrite identical content (even if mtime updates).
    writeFileSync(targetMjs, 'export const v = 1;\n', 'utf8');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(reloads, 0);

    // Edit non-matching .txt file.
    writeFileSync(ignoredTxt, 'changed\n', 'utf8');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(reloads, 0);

    // Real content change on .mjs triggers reload.
    writeFileSync(targetMjs, 'export const v = 2;\n', 'utf8');
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(reloads, 1);

    // Verify checkNow detects real .json change directly.
    writeFileSync(targetJson, '{"v":2}\n', 'utf8');
    assert.equal(watcher.checkNow(), true);
  } finally {
    watcher.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createSettingsStore preserves lastGood on corruption and refuses blind overwrite on fresh store', () => {
  const dir = makeTempDir();
  try {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    store.write({ enabled: true, maxRetries: 9 });
    assert.equal(store.read().enabled, true);
    assert.equal(store.read().maxRetries, 9);

    // Corrupt file after lastGood is populated.
    writeFileSync(file, '{broken', 'utf8');
    const fallback = store.read();
    assert.equal(fallback.enabled, true);
    assert.equal(fallback.maxRetries, 9);

    // update() uses lastGood rather than resetting enabled/maxRetries to defaults.
    const updated = store.update({ staggerSeconds: 12 });
    assert.equal(updated.enabled, true);
    assert.equal(updated.maxRetries, 9);
    assert.equal(updated.staggerSeconds, 12);

    // Fresh store facing corrupted file must throw on update() without overwriting disk.
    writeFileSync(file, '{still-broken', 'utf8');
    const freshStore = createSettingsStore(file);
    assert.throws(() => freshStore.update({ staggerSeconds: 3 }));
    assert.equal(readFileSync(file, 'utf8'), '{still-broken');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
