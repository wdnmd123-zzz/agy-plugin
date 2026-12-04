import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractFilesFromTranscript,
  extractPathsFromClipboard,
  statPathSafe,
  toFileUri,
} from './extractor.mjs';
import {
  openDirectory,
  openWithDefaultApp,
  readClipboardText,
  revealInExplorer,
} from './os_actions.mjs';
import { createPanelHtml } from './ui.mjs';

const CONV_ID_RE = /^[0-9a-zA-Z_-]{8,128}$/;
const VALID_TABS = new Set(['reply', 'tool', 'all']);
const SETTINGS_FILE = join(homedir(), '.gemini', 'config', 'agy-reveal', 'settings.json');

export const DEFAULT_SETTINGS = Object.freeze({
  defaultTab: 'reply',
  showMissing: true,
});

export function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    defaultTab: VALID_TABS.has(src.defaultTab) ? src.defaultTab : DEFAULT_SETTINGS.defaultTab,
    showMissing: typeof src.showMissing === 'boolean' ? src.showMissing : DEFAULT_SETTINGS.showMissing,
  };
}

export function createSettingsStore(filePath = SETTINGS_FILE) {
  function read() {
    if (existsSync(filePath)) {
      try {
        return normalizeSettings(JSON.parse(readFileSync(filePath, 'utf8')));
      } catch {}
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
    return write({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) });
  }

  return { filePath, read, update };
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

export function resolveConversationTranscript(convId, brainDirs) {
  if (!convId || !CONV_ID_RE.test(convId)) return null;
  for (const brain of brainDirs) {
    const candidate = join(brain, convId, '.system_generated', 'logs', 'transcript.jsonl');
    if (existsSync(candidate)) return candidate;
  }
  return null;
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
      console.error('[agy-reveal] fatal:', err);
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
  const { SidecarApp } = await import('sidecar_sdk');
  const app = new SidecarApp();
  const html = createPanelHtml();

  app.page('/', () => html);
  app.page('/index.html', () => html);

  app.api(
    '/api/files',
    (data = {}) => {
      const settings = store.read();
      const convId = String(data?.conversationId || app.config?.conversationId || '').trim();
      const tpath = resolveConversationTranscript(convId, brainDirs);

      if (!tpath) {
        return {
          ok: true,
          conversationId: convId || null,
          found: false,
          items: [],
          counts: { reply: 0, tool: 0, all: 0 },
          transcriptMtimeMs: 0,
          transcriptSize: 0,
          settings,
          platform: process.platform,
        };
      }

      const { items, transcriptSize, transcriptMtimeMs } = extractFilesFromTranscript(tpath);
      const replyCount = items.filter((i) => i.fromReply).length;
      const toolCount = items.filter((i) => i.fromTool).length;

      return {
        ok: true,
        conversationId: convId,
        found: true,
        items,
        counts: { reply: replyCount, tool: toolCount, all: items.length },
        transcriptMtimeMs,
        transcriptSize,
        settings,
        platform: process.platform,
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
    '/api/reveal',
    async (data = {}) => {
      try {
        const raw = String(data?.path || '').trim();
        const extracted = extractPathsFromClipboard(raw);
        const target = extracted[0]?.path || raw;
        const res = await revealInExplorer(target);
        return res;
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },
    'POST',
  );

  app.api(
    '/api/open-dir',
    async (data = {}) => {
      try {
        const raw = String(data?.path || '').trim();
        const extracted = extractPathsFromClipboard(raw);
        const target = extracted[0]?.path || raw;
        return await openDirectory(target);
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },
    'POST',
  );

  app.api(
    '/api/open',
    async (data = {}) => {
      try {
        const raw = String(data?.path || '').trim();
        const extracted = extractPathsFromClipboard(raw);
        const target = extracted[0]?.path || raw;
        return await openWithDefaultApp(target);
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },
    'POST',
  );

  app.api(
    '/api/reveal-clipboard',
    async (data = {}) => {
      try {
        const supplied = typeof data?.text === 'string' && data.text.trim() ? data.text : '';
        const text = supplied || (await readClipboardText());
        if (!text || !text.trim()) {
          return { ok: false, error: '剪贴板为空' };
        }
        const candidates = extractPathsFromClipboard(text);
        if (candidates.length === 0) {
          return { ok: false, error: '剪贴板中未识别到本机文件路径或 file:// 链接' };
        }
        // Prefer the first candidate that exists on disk
        let chosen = candidates.find((c) => statPathSafe(c.path).exists) || candidates[0];
        const res = await revealInExplorer(chosen.path);
        return {
          ...res,
          path: chosen.path,
          name: basename(chosen.path) || chosen.path,
          fileUri: toFileUri(chosen.path, chosen.anchor),
          totalMatched: candidates.length,
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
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
