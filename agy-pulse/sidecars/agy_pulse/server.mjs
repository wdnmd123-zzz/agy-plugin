import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPanelHtml } from './ui.mjs';

export const MARKER = '[进度轻推]';
export const DEFAULT_NUDGE_TEXT =
  '[进度轻推] 已连续多步静默调用工具，下一回合请先随工具调用输出 1 句中文进展，勿只回文字不调工具。';

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: false,
  firstTurnRule: true,
  turnThreshold: 8,
  secondsThreshold: 120,
  maxNudges: 1,
  nudgeText: DEFAULT_NUDGE_TEXT,
  theme: 'auto',
});

const VALID_THEMES = new Set(['auto', 'dark', 'light']);
const TAIL_READ_BYTES = 262_144;
const CONV_ID_RE = /^[0-9a-zA-Z_-]{8,128}$/;
const SETTINGS_FILE = join(homedir(), '.gemini', 'config', 'agy-pulse', 'settings.json');
const LEGACY_SETTINGS_FILE = join(
  homedir(),
  '.gemini',
  'config',
  'anti-silence-nudge',
  'settings.json',
);

function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  let nudgeText = DEFAULT_NUDGE_TEXT;
  if (typeof src.nudgeText === 'string' && src.nudgeText.trim()) {
    const cleaned = src.nudgeText.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
    nudgeText = cleaned.includes(MARKER) ? cleaned : `${MARKER} ${cleaned}`;
  }
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_SETTINGS.enabled,
    firstTurnRule:
      typeof src.firstTurnRule === 'boolean' ? src.firstTurnRule : DEFAULT_SETTINGS.firstTurnRule,
    turnThreshold: clampInt(src.turnThreshold, DEFAULT_SETTINGS.turnThreshold, 1, 50),
    secondsThreshold: clampInt(src.secondsThreshold, DEFAULT_SETTINGS.secondsThreshold, 10, 1800),
    maxNudges: clampInt(src.maxNudges, DEFAULT_SETTINGS.maxNudges, 1, 10),
    nudgeText,
    theme: VALID_THEMES.has(src.theme) ? src.theme : DEFAULT_SETTINGS.theme,
  };
}

export function createSettingsStore(filePath = SETTINGS_FILE, legacyPath = LEGACY_SETTINGS_FILE) {
  function read() {
    const target = existsSync(filePath)
      ? filePath
      : legacyPath && existsSync(legacyPath)
        ? legacyPath
        : null;
    if (target) {
      try {
        const raw = JSON.parse(readFileSync(target, 'utf8'));
        return normalizeSettings(raw);
      } catch {
        // Fall back to defaults on corrupted/partial file.
      }
    }
    return { ...DEFAULT_SETTINGS };
  }

  function write(next) {
    const normalized = normalizeSettings(next);
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(normalized, null, 2) + '\n', 'utf8');
    renameSync(tmp, filePath);
    return normalized;
  }

  function update(patch = {}) {
    const current = read();
    const merged = { ...current, ...(patch && typeof patch === 'object' ? patch : {}) };
    return write(merged);
  }

  function reset() {
    return write(DEFAULT_SETTINGS);
  }

  return { filePath, read, update, reset };
}

export function findBrainDirs(dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
  const dirs = [];
  if (dataDir) {
    let cur = resolve(dataDir);
    while (true) {
      if (basename(cur) === 'sidecar_data') {
        const brain = join(dirname(cur), 'brain');
        if (existsSync(brain)) dirs.push(brain);
        break;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  for (const product of ['antigravity', 'antigravity-cli', 'antigravity-ide']) {
    const brain = join(homedir(), '.gemini', product, 'brain');
    if (existsSync(brain) && !dirs.includes(brain)) {
      dirs.push(brain);
    }
  }
  return dirs;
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

function parseIsoMs(tsStr) {
  if (typeof tsStr !== 'string' || !tsStr) return null;
  const ms = Date.parse(tsStr);
  return Number.isFinite(ms) ? ms : null;
}

export function inspectTranscript(filePath, maxNudges = 1, nowMs = Date.now()) {
  const lines = readTailLines(filePath);
  let silentTurns = 0;
  let nudgesInStretch = 0;
  let anchorMs = null;
  let oldestMs = null;
  let lastEventMs = null;
  let lastModel = '';
  let tailNudgeCount = 0;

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
    if (ts !== null) {
      if (lastEventMs === null) lastEventMs = ts;
      oldestMs = ts;
    }
    if (!lastModel && typeof obj.model === 'string' && obj.model) {
      lastModel = obj.model;
    }
    if (obj.type === 'SYSTEM_MESSAGE' && String(obj.content || '').includes(MARKER)) {
      tailNudgeCount += 1;
    }
  }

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
  const silentSeconds =
    silentTurns > 0 && refMs !== null ? Math.max(0, Math.round((nowMs - refMs) / 1000)) : 0;

  return {
    found: true,
    silentTurns,
    silentSeconds,
    nudgesInStretch,
    tailNudgeCount,
    lastModel,
    lastEventMs,
  };
}

export function resolveConversationTranscript(convId, brainDirs) {
  if (!convId || !CONV_ID_RE.test(convId)) return null;
  for (const brain of brainDirs) {
    const candidate = join(brain, convId, '.system_generated', 'logs', 'transcript.jsonl');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function createGlobalStatsScanner(brainDirs) {
  let cache = null;
  let cachedAt = 0;
  const TTL_MS = 10_000;

  return function scan(force = false) {
    const now = Date.now();
    if (!force && cache && now - cachedAt < TTL_MS) return cache;
    let scannedSessions = 0;
    let sessionsWithNudge = 0;
    let totalNudges = 0;

    for (const brain of brainDirs) {
      let entries;
      try {
        entries = readdirSync(brain, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const tp = join(brain, entry.name, '.system_generated', 'logs', 'transcript.jsonl');
        try {
          const st = statSync(tp);
          if (!st.isFile() || st.size === 0 || st.size > 64 * 1024 * 1024) continue;
          scannedSessions += 1;
          const text = readFileSync(tp, 'utf8');
          const matches = text.split(MARKER).length - 1;
          if (matches > 0) {
            sessionsWithNudge += 1;
            totalNudges += matches;
          }
        } catch {
          continue;
        }
      }
    }

    cache = { scannedSessions, sessionsWithNudge, totalNudges, updatedAt: now };
    cachedAt = now;
    return cache;
  };
}

function installEpipeGuard() {
  const isEpipe = (err) => err?.code === 'EPIPE';
  for (const stream of [process.stdout, process.stderr]) {
    stream?.on?.('error', (err) => {
      if (!isEpipe(err)) throw err;
    });
  }
  const onFatal = (err) => {
    if (isEpipe(err)) return;
    try {
      console.error('[agy-pulse] fatal:', err);
    } catch {}
    process.exit(1);
  };
  process.on('uncaughtException', onFatal);
  process.on('unhandledRejection', onFatal);
}

async function startServer() {
  installEpipeGuard();
  const store = createSettingsStore();
  if (!existsSync(store.filePath)) {
    try {
      store.update({});
    } catch {}
  }

  const brainDirs = findBrainDirs();
  const scanGlobalStats = createGlobalStatsScanner(brainDirs);
  const { SidecarApp } = await import('sidecar_sdk');
  const app = new SidecarApp();
  const html = createPanelHtml();

  app.page('/', () => html);
  app.page('/index.html', () => html);

  app.api(
    '/api/state',
    (data = {}) => {
      const settings = store.read();
      const convId = String(data?.conversationId || app.config?.conversationId || '').trim();
      const tpath = resolveConversationTranscript(convId, brainDirs);
      const current = tpath
        ? { conversationId: convId, ...inspectTranscript(tpath, settings.maxNudges) }
        : {
            conversationId: convId || null,
            found: false,
            silentTurns: 0,
            silentSeconds: 0,
            nudgesInStretch: 0,
            tailNudgeCount: 0,
            lastModel: '',
            lastEventMs: null,
          };
      const force = data?.force === '1' || data?.force === true;
      return {
        settings,
        defaults: DEFAULT_SETTINGS,
        current,
        globalStats: scanGlobalStats(force),
        settingsFile: store.filePath,
      };
    },
    'GET',
  );

  app.api(
    '/api/settings',
    (data = {}) => {
      const settings = store.update(data);
      return { ok: true, settings };
    },
    'POST',
  );

  app.api(
    '/api/reset',
    () => {
      const settings = store.reset();
      return { ok: true, settings };
    },
    'POST',
  );

  const sidecarDir = dirname(fileURLToPath(import.meta.url));
  let reloadTimer = null;
  let watcher = null;
  try {
    watcher = watch(sidecarDir, (_event, filename) => {
      if (filename && /\.(mjs|json)$/i.test(String(filename))) {
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          try {
            watcher?.close();
          } catch {}
          process.exit(0);
        }, 300);
      }
    });
    watcher.unref?.();
  } catch {}

  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, () => {
      try {
        watcher?.close();
      } catch {}
      process.exit(0);
    });
  }

  await app.run();
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  startServer();
}
