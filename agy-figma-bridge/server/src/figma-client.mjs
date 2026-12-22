import { spawn, execFile } from 'node:child_process';

const API_TIMEOUT_MS = 12000;
const STRUCTURE_TIMEOUT_MS = 15000;
const PROBE_TIMEOUT_MS = 12000;
const MAX_PREVIEW_BYTES = 900 * 1024;
const MAX_FRAMES_PER_PAGE = 80;

const VISUAL_TYPES = new Set([
  'FRAME',
  'SECTION',
  'COMPONENT',
  'COMPONENT_SET',
  'GROUP',
  'INSTANCE',
]);

function killProcessTree(child) {
  if (!child || !child.pid || child.killed) return;
  try {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    try { child.kill(); } catch { /* ignore */ }
  }
}

async function fetchJsonWithTimeout(url, headers = {}, timeoutMs = API_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const resp = await fetch(url, { headers, signal: controller.signal });
    const text = await resp.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* keep null */ }
    return { ok: resp.ok, status: resp.status, latencyMs: Date.now() - started, json, text };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - started,
      json: null,
      text: '',
      error: err.name === 'AbortError' ? `请求超时（>${timeoutMs / 1000}s）` : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testFigmaApi(token, fileKey = '') {
  if (!token) {
    return {
      ok: false,
      status: 0,
      latencyMs: 0,
      error: '未配置 FIGMA_API_KEY',
      probedAt: new Date().toISOString(),
    };
  }
  const cleanKey = String(fileKey || '').trim();
  if (!cleanKey) {
    const meRes = await fetchJsonWithTimeout('https://api.figma.com/v1/me', { 'X-Figma-Token': token }, API_TIMEOUT_MS);
    if (!meRes.ok) {
      const apiErr = meRes.json?.err || meRes.json?.message || meRes.error || `HTTP ${meRes.status}`;
      return {
        ok: false,
        mode: 'me',
        status: meRes.status,
        latencyMs: meRes.latencyMs,
        error: String(apiErr),
        probedAt: new Date().toISOString(),
      };
    }
    const me = meRes.json || {};
    return {
      ok: true,
      mode: 'me',
      status: meRes.status,
      latencyMs: meRes.latencyMs,
      fileKey: '',
      fileName: '',
      handle: me.handle || me.email || '已认证账号',
      error: '',
      probedAt: new Date().toISOString(),
    };
  }
  const url = `https://api.figma.com/v1/files/${encodeURIComponent(cleanKey)}?depth=1`;
  const res = await fetchJsonWithTimeout(url, { 'X-Figma-Token': token }, API_TIMEOUT_MS);
  if (!res.ok) {
    const apiErr = res.json?.err || res.json?.message || res.error || `HTTP ${res.status}`;
    return {
      ok: false,
      mode: 'file',
      status: res.status,
      latencyMs: res.latencyMs,
      fileKey: cleanKey,
      error: String(apiErr),
      probedAt: new Date().toISOString(),
    };
  }
  const data = res.json || {};
  const pages = (data.document?.children || []).map((p) => ({
    id: p.id,
    name: p.name,
  }));
  return {
    ok: true,
    mode: 'file',
    status: res.status,
    latencyMs: res.latencyMs,
    fileKey: cleanKey,
    fileName: data.name || cleanKey,
    lastModified: data.lastModified || '',
    version: data.version || '',
    role: data.role || '',
    editorType: data.editorType || '',
    pages,
    error: '',
    probedAt: new Date().toISOString(),
  };
}

export async function fetchFileStructure(token, fileKey) {
  if (!token) throw new Error('尚未配置有效的 Figma Personal Access Token');
  const url = `https://api.figma.com/v1/files/${encodeURIComponent(fileKey)}?depth=2`;
  const res = await fetchJsonWithTimeout(url, { 'X-Figma-Token': token }, STRUCTURE_TIMEOUT_MS);
  if (!res.ok) {
    const apiErr = res.json?.err || res.json?.message || res.error || `HTTP ${res.status}`;
    throw new Error(`拉取设计稿结构失败: ${apiErr}`);
  }
  const data = res.json || {};
  const pages = (data.document?.children || []).map((page) => {
    const rawChildren = Array.isArray(page.children) ? page.children : [];
    const frames = rawChildren
      .filter((n) => VISUAL_TYPES.has(n.type))
      .slice(0, MAX_FRAMES_PER_PAGE)
      .map((n) => ({
        id: n.id,
        name: n.name || n.type,
        type: n.type,
        width: n.absoluteBoundingBox ? Math.round(n.absoluteBoundingBox.width) : null,
        height: n.absoluteBoundingBox ? Math.round(n.absoluteBoundingBox.height) : null,
        childCount: Array.isArray(n.children) ? n.children.length : 0,
      }));
    return {
      id: page.id,
      name: page.name || page.id,
      totalChildren: rawChildren.length,
      truncated: rawChildren.filter((n) => VISUAL_TYPES.has(n.type)).length > MAX_FRAMES_PER_PAGE,
      frames,
    };
  });

  return {
    fileKey,
    fileName: data.name || fileKey,
    lastModified: data.lastModified || '',
    version: data.version || '',
    role: data.role || '',
    pages,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchNodePreview(token, fileKey, nodeId) {
  if (!token) throw new Error('尚未配置有效的 Figma Token');
  const encNode = encodeURIComponent(nodeId);
  const imgApiUrl = `https://api.figma.com/v1/images/${encodeURIComponent(fileKey)}?ids=${encNode}&format=png&scale=0.5`;
  const nodeApiUrl = `https://api.figma.com/v1/files/${encodeURIComponent(fileKey)}/nodes?ids=${encNode}&depth=1`;

  const [imgRes, nodeRes] = await Promise.all([
    fetchJsonWithTimeout(imgApiUrl, { 'X-Figma-Token': token }, API_TIMEOUT_MS),
    fetchJsonWithTimeout(nodeApiUrl, { 'X-Figma-Token': token }, API_TIMEOUT_MS),
  ]);

  let meta = null;
  const doc = nodeRes.json?.nodes?.[nodeId]?.document;
  if (doc) {
    meta = {
      id: doc.id,
      name: doc.name || doc.id,
      type: doc.type || '',
      width: doc.absoluteBoundingBox ? Math.round(doc.absoluteBoundingBox.width) : null,
      height: doc.absoluteBoundingBox ? Math.round(doc.absoluteBoundingBox.height) : null,
      children: (doc.children || []).slice(0, 20).map((c) => ({ id: c.id, name: c.name, type: c.type })),
    };
  }

  let dataUrl = '';
  let previewError = '';
  const signedUrl = imgRes.json?.images?.[nodeId];
  if (!imgRes.ok) {
    previewError = imgRes.json?.err || imgRes.error || `图片渲染接口 HTTP ${imgRes.status}`;
  } else if (!signedUrl) {
    previewError = '该节点暂不支持渲染 PNG 缩略图';
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    try {
      const binResp = await fetch(signedUrl, { signal: controller.signal });
      if (!binResp.ok) {
        previewError = `下载缩略图失败 HTTP ${binResp.status}`;
      } else {
        const buf = Buffer.from(await binResp.arrayBuffer());
        if (buf.byteLength > MAX_PREVIEW_BYTES) {
          previewError = `缩略图过大（${Math.round(buf.byteLength / 1024)} KB > 900 KB），已跳过内联展示`;
        } else {
          dataUrl = `data:image/png;base64,${buf.toString('base64')}`;
        }
      }
    } catch (err) {
      previewError = err.name === 'AbortError' ? '下载缩略图超时' : err.message;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    fileKey,
    nodeId,
    meta,
    dataUrl,
    previewError,
    fetchedAt: new Date().toISOString(),
  };
}

export async function probeLocalFigmaMcp(rawCfg) {
  const started = Date.now();
  if (!rawCfg || !rawCfg.command) {
    return {
      ok: false,
      latencyMs: 0,
      serverInfo: null,
      tools: [],
      error: '未找到有效的本地 figma-developer-mcp 启动配置',
      stderrTail: '',
      probedAt: new Date().toISOString(),
    };
  }

  const rawCmd = String(rawCfg.command).trim();
  const rawArgs = Array.isArray(rawCfg.args) ? rawCfg.args.map(String) : [];
  const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(rawCmd);
  const cmd = isWinCmd ? 'cmd.exe' : rawCmd;
  const args = isWinCmd ? ['/c', rawCmd, ...rawArgs] : rawArgs;
  const env = { ...process.env, ...(rawCfg.env || {}) };

  let child = null;
  let settled = false;
  let stdoutBuf = '';
  let stderrBuf = '';
  const pending = new Map();
  let nextId = 1;

  const sendJson = (obj) => {
    if (!child || !child.stdin || child.stdin.destroyed) return;
    child.stdin.write(`${JSON.stringify(obj)}\n`, 'utf8');
  };

  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId;
      nextId += 1;
      pending.set(id, { resolve, reject });
      sendJson({ jsonrpc: '2.0', id, method, params });
    });

  return new Promise((resolve) => {
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killProcessTree(child);
      resolve({
        ...payload,
        latencyMs: Date.now() - started,
        stderrTail: stderrBuf.slice(-1000).trim(),
        probedAt: new Date().toISOString(),
      });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        serverInfo: null,
        tools: [],
        error: `本地 MCP 握手超时（>${PROBE_TIMEOUT_MS / 1000}s）`,
      });
    }, PROBE_TIMEOUT_MS);

    try {
      child = spawn(cmd, args, {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
      });
    } catch (err) {
      finish({ ok: false, serverInfo: null, tools: [], error: `启动失败: ${err.message}` });
      return;
    }

    child.on('error', (err) => {
      finish({ ok: false, serverInfo: null, tools: [], error: `进程错误: ${err.message}` });
    });

    child.on('exit', (code, signal) => {
      if (!settled) {
        finish({
          ok: false,
          serverInfo: null,
          tools: [],
          error: `进程提前退出 (code=${code ?? 'null'}, signal=${signal ?? 'null'})`,
        });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 4096) stderrBuf = stderrBuf.slice(-4096);
    });

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      let nl = stdoutBuf.indexOf('\n');
      while (nl !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        nl = stdoutBuf.indexOf('\n');
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id !== undefined && pending.has(msg.id)) {
          const { resolve: res, reject: rej } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        }
      }
    });

    (async () => {
      try {
        const initRes = await rpc('initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'agy-figma-bridge-probe', version: '1.0.0' },
        });
        sendJson({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
        let tools = [];
        if (initRes?.capabilities?.tools) {
          const tRes = await rpc('tools/list', {});
          tools = (tRes?.tools || []).map((t) => ({
            name: t.name,
            description: t.description || '',
            parameters: t.inputSchema || null,
          }));
        }
        finish({
          ok: true,
          serverInfo: initRes?.serverInfo || null,
          tools,
          error: '',
        });
      } catch (err) {
        finish({ ok: false, serverInfo: null, tools: [], error: err.message || String(err) });
      }
    })();
  });
}

export async function triggerAntigravityRefresh() {
  const addr = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = (process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (!addr || !csrf) {
    return {
      supported: false,
      ok: false,
      message: '请点击 Antigravity 右上角「… → MCP Servers → 刷新」（或重启客户端）以加载最新 Figma MCP 配置。',
    };
  }
  try {
    const resp = await fetch(`http://${addr}/exa.language_server_pb.LanguageServerService/RefreshMcpServers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': csrf,
      },
      body: JSON.stringify({ serverName: 'figma-developer-mcp' }),
    });
    if (!resp.ok) {
      return { supported: true, ok: false, message: `重载失败 HTTP ${resp.status}` };
    }
    return { supported: true, ok: true, message: '已触发 figma-developer-mcp 重载' };
  } catch (err) {
    return { supported: true, ok: false, message: `重载异常: ${err.message}` };
  }
}
