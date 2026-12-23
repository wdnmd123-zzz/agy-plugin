import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  FIRST_TURN_RULE_TEXT,
  handlePayload,
  MARKER,
} from '../hooks/silent_turn_nudge.mjs';
import {
  createCodeReloadWatcher,
  createGlobalStatsScanner,
  createSettingsStore,
} from '../sidecars/agy_pulse/server.mjs';

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'agy-pulse-test-'));
}

test('createCodeReloadWatcher ignores atime, identical content, and non-matching files, reloads on real edits', async () => {
  const dir = makeTempDir();
  const targetMjs = join(dir, 'panel.mjs');
  const targetJson = join(dir, 'sidecar.json');
  const ignoredTxt = join(dir, 'notes.txt');
  writeFileSync(targetMjs, 'export const version = 1;\n', 'utf8');
  writeFileSync(targetJson, '{"ok":true}\n', 'utf8');
  writeFileSync(ignoredTxt, 'a\n', 'utf8');

  let reloads = 0;
  const watcher = createCodeReloadWatcher(dir, () => {
    reloads += 1;
  }, { delayMs: 60 });

  try {
    await new Promise((r) => setTimeout(r, 80));

    // Only change atime while preserving mtime.
    const st = statSync(targetMjs);
    utimesSync(targetMjs, new Date(st.atimeMs - 20_000), new Date(st.mtimeMs));
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(watcher.checkNow(), false);
    assert.equal(reloads, 0);

    // Rewrite identical content.
    writeFileSync(targetMjs, 'export const version = 1;\n', 'utf8');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(reloads, 0);

    // Modify unrelated .txt file.
    writeFileSync(ignoredTxt, 'b\n', 'utf8');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(reloads, 0);

    // Real change to .mjs triggers reload.
    writeFileSync(targetMjs, 'export const version = 2;\n', 'utf8');
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(reloads, 1);

    // Direct check detects real .json change.
    writeFileSync(targetJson, '{"ok":false}\n', 'utf8');
    assert.equal(watcher.checkNow(), true);
  } finally {
    watcher.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createSettingsStore handles defaults, legacy fallback, atomic write, corruption resilience, and preserveEnabled reset', () => {
  const dir = makeTempDir();
  try {
    const file = join(dir, 'agy-pulse', 'settings.json');
    const legacy = join(dir, 'legacy', 'settings.json');
    mkdirSync(join(dir, 'legacy'), { recursive: true });

    // Defaults when neither exists.
    const emptyStore = createSettingsStore(file, legacy);
    assert.equal(emptyStore.read().enabled, false);

    // Legacy fallback read.
    writeFileSync(
      legacy,
      JSON.stringify({ enabled: true, turnThreshold: 12, secondsThreshold: 180 }),
      'utf8',
    );
    const migratedStore = createSettingsStore(file, legacy);
    assert.equal(migratedStore.read().enabled, true);
    assert.equal(migratedStore.read().turnThreshold, 12);

    // Atomic write leaves no .tmp artifacts.
    migratedStore.update({ secondsThreshold: 240 });
    const dirFiles = readdirSync(join(dir, 'agy-pulse'));
    assert.deepEqual(dirFiles, ['settings.json']);
    assert.equal(migratedStore.read().enabled, true);
    assert.equal(migratedStore.read().secondsThreshold, 240);

    // Corrupted file keeps lastGood on read() and update().
    writeFileSync(file, '{corrupted', 'utf8');
    assert.equal(migratedStore.read().enabled, true);
    assert.equal(migratedStore.read().secondsThreshold, 240);

    const updated = migratedStore.update({ turnThreshold: 6 });
    assert.equal(updated.enabled, true);
    assert.equal(updated.turnThreshold, 6);
    assert.equal(updated.secondsThreshold, 240);

    // Fresh store facing corrupted file throws on update() without overwriting disk.
    writeFileSync(file, '{bad-json', 'utf8');
    const freshStore = createSettingsStore(file, legacy);
    assert.throws(() => freshStore.update({ turnThreshold: 5 }));
    assert.equal(readFileSync(file, 'utf8'), '{bad-json');

    // preserveEnabled reset restores thresholds while keeping enabled true.
    migratedStore.update({ enabled: true, turnThreshold: 20, secondsThreshold: 300, maxNudges: 4 });
    const resetKeep = migratedStore.reset({ preserveEnabled: true });
    assert.equal(resetKeep.enabled, true);
    assert.equal(resetKeep.turnThreshold, 8);
    assert.equal(resetKeep.secondsThreshold, 120);
    assert.equal(resetKeep.maxNudges, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createGlobalStatsScanner counts nudges accurately and updates incrementally', () => {
  const dir = makeTempDir();
  try {
    const brain = join(dir, 'brain');
    const s1 = join(brain, 'session-1', '.system_generated', 'logs');
    const s2 = join(brain, 'session-2', '.system_generated', 'logs');
    mkdirSync(s1, { recursive: true });
    mkdirSync(s2, { recursive: true });

    const t1 = join(s1, 'transcript.jsonl');
    const t2 = join(s2, 'transcript.jsonl');
    writeFileSync(t1, JSON.stringify({ type: 'SYSTEM_MESSAGE', content: `${MARKER} 1` }) + '\n', 'utf8');
    writeFileSync(t2, JSON.stringify({ type: 'USER_INPUT', content: 'hi' }) + '\n', 'utf8');

    const scan = createGlobalStatsScanner([brain]);
    const r1 = scan(true);
    assert.equal(r1.scannedSessions, 2);
    assert.equal(r1.sessionsWithNudge, 1);
    assert.equal(r1.totalNudges, 1);

    // Append another nudge to s2 (force bypasses TTL).
    writeFileSync(
      t2,
      JSON.stringify({ type: 'SYSTEM_MESSAGE', content: `${MARKER} 2` }) + '\n' +
        JSON.stringify({ type: 'SYSTEM_MESSAGE', content: `${MARKER} 3` }) + '\n',
      'utf8',
    );
    const r2 = scan(true);
    assert.equal(r2.scannedSessions, 2);
    assert.equal(r2.sessionsWithNudge, 2);
    assert.equal(r2.totalNudges, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hooks/silent_turn_nudge.mjs respects enabled toggle and injects on SessionStart / silent threshold', () => {
  const dir = makeTempDir();
  try {
    const settingsPath = join(dir, 'settings.json');
    const legacyPath = join(dir, 'missing-legacy.json');
    const transcriptPath = join(dir, 'transcript.jsonl');

    const nowMs = Date.parse('2026-12-23T07:00:00Z');
    const rows = [
      { type: 'USER_INPUT', content: 'do work', created_at: new Date(nowMs - 20_000).toISOString() },
      { type: 'PLANNER_RESPONSE', content: '', tool_calls: [{ name: 'read_file' }], created_at: new Date(nowMs - 15_000).toISOString() },
      { type: 'PLANNER_RESPONSE', content: '', tool_calls: [{ name: 'read_file' }], created_at: new Date(nowMs - 10_000).toISOString() },
    ];
    writeFileSync(transcriptPath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

    // Disabled -> empty injection.
    writeFileSync(settingsPath, JSON.stringify({ enabled: false, turnThreshold: 2 }), 'utf8');
    assert.deepEqual(
      handlePayload({ hookEventName: 'SessionStart' }, { settingsPath, legacyPath, nowMs }),
      {},
    );
    assert.deepEqual(
      handlePayload(
        { hookEventName: 'PreInvocation', invocationNum: 3, transcriptPath },
        { settingsPath, legacyPath, nowMs },
      ),
      {},
    );

    // Enabled -> SessionStart injects rule, PreInvocation at threshold injects nudge.
    writeFileSync(
      settingsPath,
      JSON.stringify({ enabled: true, firstTurnRule: true, turnThreshold: 2, secondsThreshold: 120, maxNudges: 1 }),
      'utf8',
    );
    const startRes = handlePayload(
      { hookEventName: 'SessionStart' },
      { settingsPath, legacyPath, nowMs },
    );
    assert.equal(startRes.injectSteps?.[0]?.systemMessage?.systemMessage, FIRST_TURN_RULE_TEXT);

    const nudgeRes = handlePayload(
      { hookEventName: 'PreInvocation', invocationNum: 3, transcriptPath },
      { settingsPath, legacyPath, nowMs },
    );
    assert.ok(nudgeRes.injectSteps?.[0]?.systemMessage?.systemMessage?.includes(MARKER));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
