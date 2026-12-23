import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const DEFAULT_RESUME_PROMPT = '额度已恢复，请继续刚才未完成的工作。';

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  enableDbFallback: true,
  resumePrompt: DEFAULT_RESUME_PROMPT,
  resetBufferSeconds: 15,
  staggerSeconds: 5,
  maxRetries: 5,
  rateLimitCooldownSeconds: 120,
});

export const MAX_HISTORY_ITEMS = 50;
export const MAX_FINGERPRINT_ENTRIES = 200;

export function resolveDataDir(env = process.env) {
  const override = String(env?.QUOTA_AUTO_RESUME_DATA_DIR || '').trim();
  return override || join(homedir(), '.gemini', 'config', 'quota-auto-resume');
}

export function getDataPaths(dataDir = resolveDataDir()) {
  return {
    dataDir,
    settingsFile: join(dataDir, 'settings.json'),
    stateFile: join(dataDir, 'state.json'),
    eventsDir: join(dataDir, 'events'),
  };
}

function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function sanitizeResumePrompt(value) {
  const raw = typeof value === 'string' ? value : '';
  const cleaned = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim();
  const stripped = cleaned.replace(/^-+/, '').trim();
  return (stripped || DEFAULT_RESUME_PROMPT).slice(0, 500);
}

export function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_SETTINGS.enabled,
    enableDbFallback:
      typeof src.enableDbFallback === 'boolean'
        ? src.enableDbFallback
        : DEFAULT_SETTINGS.enableDbFallback,
    resumePrompt:
      typeof src.resumePrompt === 'string' && src.resumePrompt.trim()
        ? sanitizeResumePrompt(src.resumePrompt)
        : DEFAULT_SETTINGS.resumePrompt,
    resetBufferSeconds: clampInt(
      src.resetBufferSeconds,
      DEFAULT_SETTINGS.resetBufferSeconds,
      0,
      600,
    ),
    staggerSeconds: clampInt(src.staggerSeconds, DEFAULT_SETTINGS.staggerSeconds, 0, 120),
    maxRetries: clampInt(src.maxRetries, DEFAULT_SETTINGS.maxRetries, 1, 20),
    rateLimitCooldownSeconds: clampInt(
      src.rateLimitCooldownSeconds,
      DEFAULT_SETTINGS.rateLimitCooldownSeconds,
      30,
      3600,
    ),
  };
}

export function createEmptyState(nowMs = Date.now()) {
  return {
    version: 1,
    queue: {},
    history: [],
    dismissedFingerprints: {},
    handledFingerprints: {},
    updatedAt: nowMs,
  };
}

function pruneMap(mapObj, maxEntries = MAX_FINGERPRINT_ENTRIES) {
  if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) return {};
  const entries = Object.entries(mapObj).filter(([k, v]) => k && typeof v === 'string' && v);
  if (entries.length <= maxEntries) return Object.fromEntries(entries);
  return Object.fromEntries(entries.slice(entries.length - maxEntries));
}

export function normalizeState(raw = {}, nowMs = Date.now()) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const queue = {};
  if (src.queue && typeof src.queue === 'object' && !Array.isArray(src.queue)) {
    for (const [cid, item] of Object.entries(src.queue)) {
      if (!cid || !item || typeof item !== 'object' || Array.isArray(item)) continue;
      queue[cid] = { ...item, conversationId: cid };
    }
  }
  const history = Array.isArray(src.history)
    ? src.history.filter((x) => x && typeof x === 'object').slice(0, MAX_HISTORY_ITEMS)
    : [];
  return {
    version: 1,
    queue,
    history,
    dismissedFingerprints: pruneMap(src.dismissedFingerprints),
    handledFingerprints: pruneMap(src.handledFingerprints),
    updatedAt: Number.isFinite(Number(src.updatedAt)) ? Number(src.updatedAt) : nowMs,
  };
}

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Tiny synchronous spin for Windows EPERM/EBUSY rename retries.
  }
}

export function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const payload = JSON.stringify(data, null, 2) + '\n';
  const unique = `${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}`;
  const tmp = `${filePath}.${unique}.tmp`;
  writeFileSync(tmp, payload, 'utf8');
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      renameSync(tmp, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES') {
        sleepSync(15 * (attempt + 1));
        continue;
      }
      break;
    }
  }
  try {
    unlinkSync(tmp);
  } catch {}
  if (lastErr && (lastErr.code === 'EPERM' || lastErr.code === 'EBUSY' || lastErr.code === 'EACCES')) {
    writeFileSync(filePath, payload, 'utf8');
    return;
  }
  throw lastErr;
}

function isRetryableFsError(err) {
  const code = err?.code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
}

function readJsonWithRetry(filePath) {
  if (!existsSync(filePath)) {
    return { status: 'missing' };
  }
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return { status: 'ok', data: JSON.parse(readFileSync(filePath, 'utf8')) };
    } catch (err) {
      if (err?.code === 'ENOENT') {
        if (attempt < 2) {
          sleepSync(15);
          continue;
        }
        return { status: 'missing' };
      }
      lastErr = err;
      if ((isRetryableFsError(err) || err instanceof SyntaxError) && attempt < 2) {
        sleepSync(15);
        continue;
      }
      break;
    }
  }
  return { status: 'error', error: lastErr };
}

export function createSettingsStore(filePath = getDataPaths().settingsFile) {
  let lastGood = null;

  function read() {
    const res = readJsonWithRetry(filePath);
    if (res.status === 'ok') {
      const normalized = normalizeSettings(res.data);
      lastGood = normalized;
      return { ...normalized };
    }
    if (res.status === 'error' && lastGood) {
      return { ...lastGood };
    }
    return { ...DEFAULT_SETTINGS };
  }

  function write(next) {
    const normalized = normalizeSettings(next);
    writeJsonAtomic(filePath, normalized);
    lastGood = normalized;
    return { ...normalized };
  }

  function update(patch = {}) {
    const res = readJsonWithRetry(filePath);
    let current;
    if (res.status === 'ok') {
      current = normalizeSettings(res.data);
      lastGood = current;
    } else if (res.status === 'error') {
      if (lastGood) {
        current = lastGood;
      } else {
        throw new Error(`Failed to read settings file: ${res.error?.message || 'corrupted JSON'}`);
      }
    } else {
      current = lastGood ?? DEFAULT_SETTINGS;
    }
    const merged = { ...current, ...(patch && typeof patch === 'object' ? patch : {}) };
    return write(merged);
  }

  function reset() {
    return write(DEFAULT_SETTINGS);
  }

  return { filePath, read, write, update, reset };
}

export function createStateStore(filePath = getDataPaths().stateFile) {
  function read() {
    try {
      if (existsSync(filePath)) {
        return normalizeState(JSON.parse(readFileSync(filePath, 'utf8')));
      }
    } catch {}
    return createEmptyState();
  }

  function write(next) {
    const normalized = normalizeState({ ...next, updatedAt: Date.now() });
    writeJsonAtomic(filePath, normalized);
    return normalized;
  }

  return { filePath, read, write };
}

export function enqueueHookEvent(event, eventsDir = getDataPaths().eventsDir) {
  mkdirSync(eventsDir, { recursive: true });
  const ts = String(Date.now()).padStart(14, '0');
  const id = `${ts}-${process.pid}-${randomBytes(4).toString('hex')}`;
  const target = join(eventsDir, `${id}.json`);
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...event, eventId: id }), 'utf8');
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      renameSync(tmp, target);
      return target;
    } catch (err) {
      lastErr = err;
      if (err?.code === 'EPERM' || err?.code === 'EBUSY') {
        sleepSync(10 * (attempt + 1));
        continue;
      }
      break;
    }
  }
  try {
    unlinkSync(tmp);
  } catch {}
  throw lastErr;
}

export function drainHookEvents(eventsDir = getDataPaths().eventsDir) {
  if (!existsSync(eventsDir)) return [];
  let names = [];
  try {
    names = readdirSync(eventsDir)
      .filter((name) => name.endsWith('.json') && !name.endsWith('.tmp'))
      .sort();
  } catch {
    return [];
  }
  const events = [];
  for (const name of names) {
    const full = join(eventsDir, name);
    try {
      const raw = readFileSync(full, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        events.push(parsed);
      }
    } catch {
      // Drop malformed event file so it doesn't stall future drains.
    } finally {
      try {
        unlinkSync(full);
      } catch {}
    }
  }
  return events;
}
