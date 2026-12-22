import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const SERVER_BIN = path.join(PLUGIN_ROOT, 'server', 'index.mjs');
const TEMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-figma-bridge-smoke-'));

function createClient(extraEnv = {}, dataDir = path.join(TEMP_ROOT, 'data')) {
  fs.mkdirSync(dataDir, { recursive: true });
  const child = spawn('node', [SERVER_BIN, `--data-dir=${dataDir}`], {
    env: { ...process.env, ...extraEnv },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let buf = '';
  let stderr = '';
  let nextId = 1;
  const pending = new Map();

  child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
  child.stdout.on('data', (c) => {
    buf += c.toString('utf8');
    let nl = buf.indexOf('\n');
    while (nl !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      nl = buf.indexOf('\n');
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    }
  });

  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC timeout: ${method} (stderr: ${stderr.slice(-400)})`));
      }, 20000);
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  return {
    rpc,
    close: () => { try { child.kill(); } catch { /* ignore */ } },
  };
}

try {
  // 1. Fresh isolated config: verify clean default state, MCP contract, and UI resource
  console.log('[1/2] Testing fresh state, MCP contract, and UI resource...');
  const emptyCfg = path.join(TEMP_ROOT, 'empty_mcp_config.json');
  const fresh = createClient({ AGY_FIGMA_BRIDGE_CONFIG_PATH: emptyCfg }, path.join(TEMP_ROOT, 'fresh-data'));
  try {
    const init = await fresh.rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'smoke', version: '1.0.0' },
    });
    assert.equal(init.serverInfo.name, 'agy-figma-bridge');

    const toolsList = await fresh.rpc('tools/list', {});
    const openTool = toolsList.tools.find((t) => t.name === 'open_figma_bridge');
    assert.ok(openTool);
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://figma-bridge/app.html');
    const eps = openTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
    assert.ok(eps.some((e) => e.type === 'aux_pane'));
    assert.ok(eps.some((e) => e.type === 'global'));

    const saveTool = toolsList.tools.find((t) => t.name === 'app_save_config');
    assert.deepEqual(saveTool._meta?.ui?.visibility, ['app']);

    const htmlRes = await fresh.rpc('resources/read', { uri: 'ui://figma-bridge/app.html' });
    assert.equal(htmlRes.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(htmlRes.contents[0].text.length > 5000);

    const openRes = await fresh.rpc('tools/call', { name: 'open_figma_bridge', arguments: {} });
    const sc = openRes.structuredContent;
    assert.equal(sc.status, 'missing');
    assert.deepEqual(sc.bookmarks, []);
    assert.equal(sc.activeFileKey, '');
    console.log('  OK: Fresh state is clean, MCP contract and bundled UI HTML verified.');
  } finally {
    fresh.close();
  }

  // 2. Isolated config write / bookmark / secret preservation / toggle / backup restore
  console.log('[2/2] Testing isolated bookmark, config save, token preserve, toggle & backup restore...');
  const tempCfg = path.join(TEMP_ROOT, 'temp_mcp_config.json');
  const fakeBin = path.join(TEMP_ROOT, 'figma-developer-mcp', 'dist', 'bin.js');
  const fakeToken = 'figd_FAKE_TEST_TOKEN_12345678901234567890';
  fs.writeFileSync(tempCfg, JSON.stringify({
    mcpServers: {
      'other-server': { command: 'node', args: ['other.js'] },
      'figma-developer-mcp': {
        command: 'node',
        args: [fakeBin, '--stdio'],
        env: { FIGMA_API_KEY: fakeToken },
      },
    },
  }, null, 2));

  const iso = createClient({ AGY_FIGMA_BRIDGE_CONFIG_PATH: tempCfg }, path.join(TEMP_ROOT, 'iso-data'));
  try {
    await iso.rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'smoke-iso', version: '1.0.0' },
    });

    const openRes = await iso.rpc('tools/call', { name: 'open_figma_bridge', arguments: {} });
    assert.ok(!JSON.stringify(openRes).includes(fakeToken), 'Raw token MUST NOT leak');

    const bmRes = await iso.rpc('tools/call', {
      name: 'app_parse_and_save_bookmark',
      arguments: {
        urlOrKey: 'https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Demo-Design?node-id=12-34',
        name: 'Demo Design',
      },
    });
    assert.equal(bmRes.structuredContent.parsed.fileKey, 'AbCdEfGhIjKlMnOpQrStUv');
    assert.equal(bmRes.structuredContent.parsed.nodeId, '12:34');

    const delBm = await iso.rpc('tools/call', {
      name: 'app_delete_bookmark',
      arguments: { fileKey: 'AbCdEfGhIjKlMnOpQrStUv' },
    });
    assert.deepEqual(delBm.structuredContent.bookmarks, []);

    await iso.rpc('tools/call', {
      name: 'app_save_config',
      arguments: {
        binPath: fakeBin,
        token: '__KEEP_SECRET__',
        keepToken: true,
        format: 'json',
        imageDir: path.join(TEMP_ROOT, 'assets'),
        noTelemetry: true,
        tokenExpiresDays: 90,
      },
    });
    const afterSave = JSON.parse(fs.readFileSync(tempCfg, 'utf8'));
    assert.ok(afterSave.mcpServers['other-server'], 'Sibling server must be preserved');
    assert.equal(afterSave.mcpServers['figma-developer-mcp'].env.FIGMA_API_KEY, fakeToken);
    assert.ok(afterSave.mcpServers['figma-developer-mcp'].args.includes('--format=json'));
    assert.ok(afterSave.mcpServers['figma-developer-mcp'].args.includes('--no-telemetry'));

    const dis = await iso.rpc('tools/call', { name: 'app_toggle_figma_mcp', arguments: { enable: false } });
    assert.equal(dis.structuredContent.status, 'disabled');
    const en = await iso.rpc('tools/call', { name: 'app_toggle_figma_mcp', arguments: { enable: true } });
    assert.equal(en.structuredContent.status, 'enabled');

    const latestBackup = en.structuredContent.backups[0].filename;
    await iso.rpc('tools/call', { name: 'app_restore_backup', arguments: { filename: latestBackup } });
    const afterRestore = JSON.parse(fs.readFileSync(tempCfg, 'utf8'));
    assert.ok(afterRestore.mcpServers['other-server']);
    console.log('  OK: Bookmarks, sibling preservation, token masking, pause/resume & backup restore passed.');
  } finally {
    iso.close();
  }

  console.log('ALL_FIGMA_BRIDGE_SMOKE_TESTS_PASSED');
} finally {
  fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
}
