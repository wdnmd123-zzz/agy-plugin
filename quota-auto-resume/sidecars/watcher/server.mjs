import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createResumeCoordinator } from '../../lib/resume.mjs';
import { createSettingsStore, createStateStore, getDataPaths } from '../../lib/store.mjs';
import { createPanelHtml } from './ui.mjs';

function hashFileSync(filePath) {
  return createHash('sha1').update(readFileSync(filePath)).digest('hex');
}

export function createCodeReloadWatcher(
  dir,
  onReload,
  { delayMs = 300, pattern = /\.(mjs|json)$/i } = {},
) {
  const snapshot = new Map();

  function captureSnapshot(initial = false) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return false;
    }

    const currentNames = new Set();
    let changed = false;

    for (const entry of entries) {
      if (!entry.isFile() || !pattern.test(entry.name)) continue;
      currentNames.add(entry.name);
      const fullPath = join(dir, entry.name);
      let st;
      try {
        st = statSync(fullPath);
      } catch {
        continue;
      }
      const size = st.size;
      const mtimeMs = Math.trunc(st.mtimeMs);
      const prev = snapshot.get(entry.name);

      if (!initial && prev && prev.size === size && prev.mtimeMs === mtimeMs) {
        continue;
      }

      let hash;
      try {
        hash = hashFileSync(fullPath);
      } catch {
        continue;
      }

      if (!prev) {
        snapshot.set(entry.name, { size, mtimeMs, hash });
        if (!initial) changed = true;
      } else if (prev.hash !== hash) {
        snapshot.set(entry.name, { size, mtimeMs, hash });
        changed = true;
      } else {
        snapshot.set(entry.name, { size, mtimeMs, hash });
      }
    }

    for (const name of [...snapshot.keys()]) {
      if (!currentNames.has(name)) {
        snapshot.delete(name);
        if (!initial) changed = true;
      }
    }

    return changed;
  }

  captureSnapshot(true);

  let reloadTimer = null;
  let watcher = null;
  let closed = false;

  function close() {
    closed = true;
    if (reloadTimer) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
    try {
      watcher?.close();
    } catch {}
  }

  try {
    watcher = watch(dir, (_event, filename) => {
      if (closed) return;
      if (filename && !pattern.test(String(filename))) return;
      if (!captureSnapshot(false)) return;
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        if (closed) return;
        close();
        onReload();
      }, delayMs);
      reloadTimer.unref?.();
    });
    watcher.unref?.();
  } catch {}

  return {
    close,
    checkNow: () => captureSnapshot(false),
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
      console.error('[quota-auto-resume] fatal:', err);
    } catch {}
    process.exit(1);
  };
  process.on('uncaughtException', onFatal);
  process.on('unhandledRejection', onFatal);
}

async function startServer() {
  installEpipeGuard();

  const paths = getDataPaths();
  mkdirSync(paths.eventsDir, { recursive: true });
  const settingsStore = createSettingsStore(paths.settingsFile);
  if (!existsSync(settingsStore.filePath)) {
    try {
      settingsStore.reset();
    } catch {}
  }
  const stateStore = createStateStore(paths.stateFile);

  const coordinator = createResumeCoordinator({
    settingsStore,
    stateStore,
    eventsDir: paths.eventsDir,
  });
  coordinator.start(3000);

  let eventWatcher = null;
  try {
    eventWatcher = watch(paths.eventsDir, () => {
      void coordinator.tick();
    });
    eventWatcher.unref?.();
  } catch {}

  const sidecarDir = dirname(fileURLToPath(import.meta.url));
  const codeWatcher = createCodeReloadWatcher(sidecarDir, () => {
    coordinator.stop();
    try { eventWatcher?.close(); } catch {}
    process.exit(0);
  });

  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, () => {
      coordinator.stop();
      try { eventWatcher?.close(); } catch {}
      codeWatcher.close();
      process.exit(0);
    });
  }

  if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
    const { SidecarApp } = await import('sidecar_sdk');
    const app = new SidecarApp();
    const html = createPanelHtml();

    app.page('/', () => html);
    app.page('/index.html', () => html);

    app.api(
      '/api/state',
      (data = {}) => {
        const convId = String(data?.conversationId || app.config?.conversationId || '').trim();
        return coordinator.getSnapshot(convId);
      },
      'GET',
    );

    app.api(
      '/api/settings',
      (data = {}) => ({ ok: true, settings: settingsStore.update(data) }),
      'POST',
    );

    app.api(
      '/api/reset-settings',
      () => ({ ok: true, settings: settingsStore.reset() }),
      'POST',
    );

    app.api(
      '/api/queue/add',
      async (data = {}) => coordinator.addManual(data?.conversationId || app.config?.conversationId || ''),
      'POST',
    );

    app.api(
      '/api/queue/remove',
      (data = {}) => coordinator.removeItem(data?.conversationId || ''),
      'POST',
    );

    app.api(
      '/api/queue/resume-now',
      async (data = {}) => coordinator.resumeNow(data?.conversationId || ''),
      'POST',
    );

    app.api(
      '/api/quota/refresh',
      async () => {
        const quota = await coordinator.refreshQuota({ force: true });
        return { ok: true, quota };
      },
      'POST',
    );

    app.api(
      '/api/history/clear',
      () => coordinator.clearHistory(),
      'POST',
    );

    await app.run();
  }
}

const isMain = process.argv[1] && join(process.argv[1]) === join(fileURLToPath(import.meta.url));
if (isMain) {
  startServer();
}
