import { existsSync, mkdirSync, watch } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createResumeCoordinator } from '../../lib/resume.mjs';
import { createSettingsStore, createStateStore, getDataPaths } from '../../lib/store.mjs';
import { createPanelHtml } from './ui.mjs';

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
  let reloadTimer = null;
  let codeWatcher = null;
  try {
    codeWatcher = watch(sidecarDir, (_ev, filename) => {
      if (filename && /\.(mjs|json)$/i.test(String(filename))) {
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          coordinator.stop();
          try { eventWatcher?.close(); } catch {}
          try { codeWatcher?.close(); } catch {}
          process.exit(0);
        }, 300);
      }
    });
    codeWatcher.unref?.();
  } catch {}

  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, () => {
      coordinator.stop();
      try { eventWatcher?.close(); } catch {}
      try { codeWatcher?.close(); } catch {}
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
