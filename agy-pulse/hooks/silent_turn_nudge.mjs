#!/usr/bin/env node
/**
 * Antigravity SessionStart & PreInvocation hook:
 * Lightweight cross-platform anti-silence progress nudge controlled by agy-pulse sidebar settings.
 */

import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARKER = '[进度轻推]';
export const DEFAULT_NUDGE_TEXT =
  '[进度轻推] 已连续多步静默调用工具，下一回合请先随工具调用输出 1 句中文进展，勿只回文字不调工具。';
export const FIRST_TURN_RULE_TEXT =
  '[进度规范] 用户看不到你的内部思考或原始工具结果，只能看到你输出的文本。' +
  '简单问答或 1～2 步可结束的查询保持静默直答；凡需多步排查、修改或执行耗时命令，' +
  '第一批工具调用同回合必须先附带 1 句中文开场说明准备查/做什么（勿只说不做或空正文闷头连跑），' +
  '并在关键节点、遇阻或换方向时用 1～2 句中文更新进展，不输出思维链、不刷流水账。';

export const SETTINGS_PATH = join(homedir(), '.gemini', 'config', 'agy-pulse', 'settings.json');
export const LEGACY_SETTINGS_PATH = join(
  homedir(),
  '.gemini',
  'config',
  'anti-silence-nudge',
  'settings.json',
);

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: false,
  firstTurnRule: true,
  turnThreshold: 8,
  secondsThreshold: 120,
  maxNudges: 1,
  nudgeText: DEFAULT_NUDGE_TEXT,
});

const TAIL_READ_BYTES = 262_144;
const APP_BRAIN_DIRS = ['antigravity', 'antigravity-cli', 'antigravity-ide'];

function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Tiny synchronous spin for Windows EPERM/EBUSY file retries.
  }
}

export function loadSettings(settingsPath = SETTINGS_PATH, legacyPath = LEGACY_SETTINGS_PATH) {
  const cfg = { ...DEFAULT_SETTINGS };
  const target = existsSync(settingsPath)
    ? settingsPath
    : legacyPath && existsSync(legacyPath)
      ? legacyPath
      : null;

  if (target) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const raw = JSON.parse(readFileSync(target, 'utf8'));
        if (raw && typeof raw === 'object') {
          if (typeof raw.enabled === 'boolean') cfg.enabled = raw.enabled;
          if (typeof raw.firstTurnRule === 'boolean') cfg.firstTurnRule = raw.firstTurnRule;
          cfg.turnThreshold = clampInt(raw.turnThreshold, DEFAULT_SETTINGS.turnThreshold, 1, 50);
          cfg.secondsThreshold = clampInt(
            raw.secondsThreshold,
            DEFAULT_SETTINGS.secondsThreshold,
            10,
            1800,
          );
          cfg.maxNudges = clampInt(raw.maxNudges, DEFAULT_SETTINGS.maxNudges, 1, 10);
          if (typeof raw.nudgeText === 'string' && raw.nudgeText.trim()) {
            const text = raw.nudgeText.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
            cfg.nudgeText = text.includes(MARKER) ? text : `${MARKER} ${text}`;
          }
        }
        break;
      } catch (err) {
        const retryable =
          err?.code === 'EPERM' ||
          err?.code === 'EBUSY' ||
          err?.code === 'EACCES' ||
          err instanceof SyntaxError;
        if (retryable && attempt < 2) {
          sleepSync(15);
          continue;
        }
        // Ignore malformed settings and keep defaults.
        break;
      }
    }
  }

  if (process.env.AGY_SILENT_NUDGE_TURNS?.trim()) {
    cfg.turnThreshold = clampInt(process.env.AGY_SILENT_NUDGE_TURNS, cfg.turnThreshold, 1, 50);
  }
  if (process.env.AGY_SILENT_NUDGE_SECONDS?.trim()) {
    cfg.secondsThreshold = clampInt(
      process.env.AGY_SILENT_NUDGE_SECONDS,
      cfg.secondsThreshold,
      10,
      1800,
    );
  }
  if (process.env.AGY_SILENT_NUDGE_MAX?.trim()) {
    cfg.maxNudges = clampInt(process.env.AGY_SILENT_NUDGE_MAX, cfg.maxNudges, 1, 10);
  }
  return cfg;
}

function parseIsoMs(tsStr) {
  if (typeof tsStr !== 'string' || !tsStr) return null;
  const ms = Date.parse(tsStr);
  return Number.isFinite(ms) ? ms : null;
}

function resolveTranscriptPath(payload) {
  const tp = payload?.transcriptPath;
  if (typeof tp === 'string' && tp && existsSync(tp)) {
    try {
      if (statSync(tp).isFile()) return tp;
    } catch {}
  }
  const cid = payload?.conversationId;
  if (typeof cid === 'string' && cid) {
    const homeGemini = join(homedir(), '.gemini');
    for (const appDir of APP_BRAIN_DIRS) {
      const candidate = join(homeGemini, appDir, 'brain', cid, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {}
    }
  }
  return null;
}

function readTailLines(filePath, maxBytes = TAIL_READ_BYTES) {
  let fd;
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size <= 0) return [];
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    const buf = Buffer.allocUnsafe(len);
    fd = openSync(filePath, 'r');
    readSync(fd, buf, 0, len, start);
    const lines = buf.toString('utf8').split(/\r?\n/);
    if (start > 0 && lines.length > 0) lines.shift();
    return lines;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

export function analyzeSilence(lines, nowMs, maxNudges = 1) {
  let silentTurns = 0;
  let nudgesInStretch = 0;
  let anchorMs = null;
  let oldestMs = null;

  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i];
    if (!raw || !raw.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      continue;
    }

    const ts = parseIsoMs(obj.created_at);
    if (ts !== null) oldestMs = ts;

    const stype = obj.type;
    if (stype === 'USER_INPUT' || stype === 'CHECKPOINT') {
      if (anchorMs === null) anchorMs = ts;
      break;
    }
    if (stype === 'SYSTEM_MESSAGE') {
      if (String(obj.content || '').includes(MARKER)) {
        nudgesInStretch += 1;
        if (anchorMs === null) anchorMs = ts;
        if (nudgesInStretch >= maxNudges) break;
      }
      continue;
    }
    if (stype === 'PLANNER_RESPONSE') {
      const content = String(obj.content || '').trim();
      if (content) {
        if (anchorMs === null) anchorMs = ts;
        break;
      }
      if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) {
        silentTurns += 1;
      }
    }
  }

  const refMs = anchorMs !== null ? anchorMs : oldestMs;
  const silentSeconds = refMs !== null ? Math.max(0, (nowMs - refMs) / 1000) : null;
  return { silentTurns, silentSeconds, nudgesInStretch };
}

export function handlePayload(
  payload,
  { settingsPath = SETTINGS_PATH, legacyPath = LEGACY_SETTINGS_PATH, nowMs = Date.now() } = {},
) {
  const cfg = loadSettings(settingsPath, legacyPath);
  if (!cfg.enabled) return {};

  const event = String(payload?.hookEventName || '');
  if (event === 'SessionStart') {
    if (cfg.firstTurnRule) {
      return { injectSteps: [{ systemMessage: { systemMessage: FIRST_TURN_RULE_TEXT } }] };
    }
    return {};
  }

  const invNum = payload?.invocationNum;
  if (typeof invNum === 'number' && Number.isInteger(invNum) && invNum <= 1) {
    return {};
  }

  const tpath = resolveTranscriptPath(payload);
  if (!tpath) return {};

  const lines = readTailLines(tpath);
  if (lines.length === 0) return {};

  const { silentTurns, silentSeconds, nudgesInStretch } = analyzeSilence(
    lines,
    nowMs,
    cfg.maxNudges,
  );
  if (nudgesInStretch >= cfg.maxNudges || silentTurns <= 0) return {};
  if (silentTurns >= cfg.turnThreshold) {
    return { injectSteps: [{ systemMessage: { systemMessage: cfg.nudgeText } }] };
  }
  if (silentSeconds !== null && silentSeconds >= cfg.secondsThreshold) {
    return { injectSteps: [{ systemMessage: { systemMessage: cfg.nudgeText } }] };
  }
  return {};
}

function main() {
  try {
    const rawIn = readFileSync(0, 'utf8');
    if (!rawIn.trim()) {
      process.stdout.write('{}\n');
      return;
    }
    const payload = JSON.parse(rawIn);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      process.stdout.write('{}\n');
      return;
    }
    const result = handlePayload(payload);
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch {
    process.stdout.write('{}\n');
  }
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}
