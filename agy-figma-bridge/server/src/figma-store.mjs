import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FIGMA_SERVER_KEY = 'figma-developer-mcp';
export const KEEP_SECRET_SENTINEL = '__KEEP_SECRET__';
const MAX_BACKUPS = 20;

export function resolvePaths(argv = process.argv) {
  let dataDir = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length).trim();
    } else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = String(argv[i + 1]).trim();
      i += 1;
    }
  }
  const home = os.homedir();
  const geminiDir = path.join(home, '.gemini');
  const resolvedDataDir = dataDir
    ? path.resolve(dataDir)
    : path.join(geminiDir, 'antigravity', 'plugin-data', 'agy-figma-bridge');
  const globalMcpPath = (process.env.AGY_FIGMA_BRIDGE_CONFIG_PATH || '').trim()
    ? path.resolve(process.env.AGY_FIGMA_BRIDGE_CONFIG_PATH.trim())
    : path.join(geminiDir, 'config', 'mcp_config.json');

  return {
    home,
    geminiDir,
    globalMcpPath,
    mcpCacheDir: path.join(geminiDir, 'antigravity', 'mcp', FIGMA_SERVER_KEY),
    dataDir: resolvedDataDir,
    statePath: path.join(resolvedDataDir, 'state.json'),
    disabledPath: path.join(resolvedDataDir, 'disabled-figma.json'),
    backupsDir: path.join(resolvedDataDir, 'backups'),
  };
}

export function maskToken(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (s.length <= 8) return '***';
  return `${s.slice(0, 6)}***(${s.length}位)`;
}

export function parseFigmaUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('请输入 Figma 设计稿链接或 File Key');

  // Bare file key (typical Figma keys are ~22 alphanumeric chars)
  if (/^[A-Za-z0-9]{15,40}$/.test(raw)) {
    return {
      fileKey: raw,
      nodeId: '',
      url: `https://www.figma.com/design/${raw}`,
    };
  }

  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('无法解析的 Figma 链接格式');
  }
  if (!/figma\.com$/i.test(u.hostname) && !/\.figma\.com$/i.test(u.hostname)) {
    throw new Error('仅支持 figma.com 链接或裸 File Key');
  }
  const m = u.pathname.match(/\/(?:design|file|proto|board)\/([A-Za-z0-9]+)/);
  if (!m) {
    throw new Error('链接中未找到有效的 fileKey（需包含 /design/ 或 /file/）');
  }
  const rawNode = u.searchParams.get('node-id') || '';
  const nodeId = rawNode ? rawNode.replace(/-/g, ':') : '';
  return {
    fileKey: m[1],
    nodeId,
    url: raw,
  };
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function loadState(paths) {
  const fallback = {
    activeFileKey: '',
    bookmarks: [],
    tokenMeta: {
      createdAt: '',
      expiresDays: 90,
      note: 'Antigravity-Local-MCP (只读)',
    },
    lastHealth: null,
  };
  const loaded = readJsonSafe(paths.statePath, null);
  if (!loaded || typeof loaded !== 'object') {
    writeJsonAtomic(paths.statePath, fallback);
    return fallback;
  }
  const bookmarks = Array.isArray(loaded.bookmarks) ? loaded.bookmarks : [];
  return {
    activeFileKey: loaded.activeFileKey || bookmarks[0]?.fileKey || '',
    bookmarks,
    tokenMeta: {
      createdAt: loaded.tokenMeta?.createdAt || '',
      expiresDays: Number(loaded.tokenMeta?.expiresDays || 90),
      note: loaded.tokenMeta?.note || '',
    },
    lastHealth: loaded.lastHealth || null,
  };
}

export function saveState(paths, nextState) {
  writeJsonAtomic(paths.statePath, nextState);
  return nextState;
}

export function addOrUpdateBookmark(paths, { fileKey, name = '', nodeId = '', url = '' }) {
  const st = loadState(paths);
  const idx = st.bookmarks.findIndex((b) => b.fileKey === fileKey);
  const entry = {
    fileKey,
    name: name.trim() || (idx >= 0 ? st.bookmarks[idx].name : fileKey),
    nodeId: nodeId || (idx >= 0 ? st.bookmarks[idx].nodeId : ''),
    url: url || (idx >= 0 ? st.bookmarks[idx].url : `https://www.figma.com/design/${fileKey}`),
  };
  if (idx >= 0) st.bookmarks[idx] = entry;
  else st.bookmarks.unshift(entry);
  st.activeFileKey = fileKey;
  saveState(paths, st);
  return st;
}

export function removeBookmark(paths, fileKey) {
  const st = loadState(paths);
  st.bookmarks = st.bookmarks.filter((b) => b.fileKey !== fileKey);
  if (st.activeFileKey === fileKey) {
    st.activeFileKey = st.bookmarks[0]?.fileKey || '';
  }
  saveState(paths, st);
  return st;
}

export function readGlobalConfigFile(paths) {
  if (!fs.existsSync(paths.globalMcpPath)) {
    return { rawObject: { mcpServers: {} }, exists: false, parseError: '' };
  }
  try {
    const text = fs.readFileSync(paths.globalMcpPath, 'utf8').replace(/^\uFEFF/, '');
    const obj = text.trim() ? JSON.parse(text) : { mcpServers: {} };
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { rawObject: { mcpServers: {} }, exists: true, parseError: 'mcp_config.json 根节点必须是对象' };
    }
    if (!obj.mcpServers || typeof obj.mcpServers !== 'object' || Array.isArray(obj.mcpServers)) {
      obj.mcpServers = {};
    }
    return { rawObject: obj, exists: true, parseError: '' };
  } catch (err) {
    return { rawObject: { mcpServers: {} }, exists: true, parseError: `JSON 解析失败: ${err.message}` };
  }
}

export function parseServerArgs(rawCfg) {
  const args = Array.isArray(rawCfg?.args) ? rawCfg.args.map(String) : [];
  let binPath = '';
  let format = 'tree';
  let imageDir = '';
  let proxy = '';
  let noTelemetry = false;
  let skipImageDownloads = false;
  let inlineToken = '';

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (!binPath && !a.startsWith('-')) {
      binPath = a;
    } else if (a === '--no-telemetry') {
      noTelemetry = true;
    } else if (a === '--skip-image-downloads') {
      skipImageDownloads = true;
    } else if (a === '--json') {
      format = 'json';
    } else if (a.startsWith('--format=')) {
      format = a.slice('--format='.length) || 'tree';
    } else if (a === '--format' && args[i + 1]) {
      format = args[++i];
    } else if (a.startsWith('--image-dir=')) {
      imageDir = a.slice('--image-dir='.length);
    } else if (a === '--image-dir' && args[i + 1]) {
      imageDir = args[++i];
    } else if (a.startsWith('--proxy=')) {
      proxy = a.slice('--proxy='.length);
    } else if (a === '--proxy' && args[i + 1]) {
      proxy = args[++i];
    } else if (a.startsWith('--figma-api-key=')) {
      inlineToken = a.slice('--figma-api-key='.length);
    } else if (a === '--figma-api-key' && args[i + 1]) {
      inlineToken = args[++i];
    }
  }

  return { binPath, format, imageDir, proxy, noTelemetry, skipImageDownloads, inlineToken };
}

function inspectInstalledPackage(binPath) {
  if (!binPath) {
    return { binExists: false, binSize: 0, version: '', installDir: '' };
  }
  const binExists = fs.existsSync(binPath);
  let binSize = 0;
  if (binExists) {
    try {
      binSize = fs.statSync(binPath).size;
    } catch {
      // ignore
    }
  }
  const pkgPath = path.resolve(path.dirname(binPath), '..', 'package.json');
  const pkg = readJsonSafe(pkgPath, null);
  return {
    binExists,
    binSize,
    version: pkg?.version || '',
    installDir: pkg ? path.dirname(pkgPath) : '',
  };
}

export function getFigmaServerEntry(paths) {
  const g = readGlobalConfigFile(paths);
  const disabled = readJsonSafe(paths.disabledPath, null);
  const activeEntry = g.rawObject.mcpServers?.[FIGMA_SERVER_KEY] || null;
  const disabledEntry = disabled?.config || null;

  let status = 'missing';
  let rawCfg = null;
  if (activeEntry) {
    status = 'enabled';
    rawCfg = activeEntry;
  } else if (disabledEntry) {
    status = 'disabled';
    rawCfg = disabledEntry;
  }

  const parsedArgs = parseServerArgs(rawCfg || {});
  const token = String(rawCfg?.env?.FIGMA_API_KEY || parsedArgs.inlineToken || '').trim();
  const isPlaceholder = !token || /^YOUR_/i.test(token) || /^</.test(token);
  const pkgInfo = inspectInstalledPackage(parsedArgs.binPath);

  return {
    status,
    parseError: g.parseError,
    rawConfig: rawCfg,
    rawToken: token,
    parsedArgs,
    hasToken: Boolean(token) && !isPlaceholder,
    isPlaceholderToken: Boolean(token) && isPlaceholder,
    tokenMasked: token ? (isPlaceholder ? token : maskToken(token)) : '',
    pkgInfo,
  };
}

export function loadCachedTools(paths) {
  if (!fs.existsSync(paths.mcpCacheDir)) return [];
  const tools = [];
  for (const file of fs.readdirSync(paths.mcpCacheDir)) {
    if (!file.endsWith('.json')) continue;
    const raw = readJsonSafe(path.join(paths.mcpCacheDir, file), null);
    if (!raw) continue;
    tools.push({
      name: raw.name || file.slice(0, -5),
      description: raw.description || '',
      parameters: raw.parameters || raw.inputSchema || null,
    });
  }
  tools.sort((a, b) => a.name.localeCompare(b.name));
  return tools;
}

function backupGlobalConfig(paths, reason = 'figma_edit') {
  if (!fs.existsSync(paths.globalMcpPath)) return null;
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  const d = new Date();
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`;
  const safeReason = String(reason).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
  const filename = `${stamp}_${safeReason}.json`;
  fs.copyFileSync(paths.globalMcpPath, path.join(paths.backupsDir, filename));

  const files = fs
    .readdirSync(paths.backupsDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse();
  for (const old of files.slice(MAX_BACKUPS)) {
    try {
      fs.unlinkSync(path.join(paths.backupsDir, old));
    } catch {
      // ignore
    }
  }
  return filename;
}

export function listBackups(paths) {
  if (!fs.existsSync(paths.backupsDir)) return [];
  return fs
    .readdirSync(paths.backupsDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse()
    .map((filename) => {
      const full = path.join(paths.backupsDir, filename);
      let stat = { size: 0, mtime: new Date() };
      try {
        stat = fs.statSync(full);
      } catch {
        // ignore
      }
      return {
        filename,
        size: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    });
}

export function restoreBackup(paths, filename) {
  const safe = path.basename(String(filename || ''));
  if (!safe || safe !== filename || !safe.endsWith('.json')) {
    throw new Error('非法的备份文件名');
  }
  const full = path.join(paths.backupsDir, safe);
  if (!fs.existsSync(full)) {
    throw new Error(`备份文件不存在: ${safe}`);
  }
  const parsed = JSON.parse(fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, ''));
  if (!parsed || typeof parsed !== 'object' || typeof parsed.mcpServers !== 'object') {
    throw new Error('备份文件缺少有效的 mcpServers 对象');
  }
  const prevBackup = backupGlobalConfig(paths, 'before_restore');
  writeJsonAtomic(paths.globalMcpPath, parsed);
  return { restored: safe, prevBackup };
}

export function saveFigmaConfig(paths, payload) {
  const entry = getFigmaServerEntry(paths);
  const binPath = String(payload.binPath || entry.parsedArgs.binPath || '').trim();
  if (!binPath) throw new Error('请填写 figma-developer-mcp 的 dist/bin.js 路径');

  let finalToken = entry.rawToken;
  if (!payload.keepToken && payload.token !== KEEP_SECRET_SENTINEL) {
    finalToken = String(payload.token || '').trim();
  }

  const args = [binPath, '--stdio'];
  const format = ['tree', 'yaml', 'json'].includes(payload.format) ? payload.format : 'tree';
  if (format !== 'tree') args.push(`--format=${format}`);
  if (payload.imageDir && String(payload.imageDir).trim()) {
    args.push(`--image-dir=${String(payload.imageDir).trim()}`);
  }
  if (payload.proxy && String(payload.proxy).trim()) {
    args.push(`--proxy=${String(payload.proxy).trim()}`);
  }
  if (payload.noTelemetry) args.push('--no-telemetry');
  if (payload.skipImageDownloads) args.push('--skip-image-downloads');

  const serverCfg = {
    command: entry.rawConfig?.command || 'node',
    args,
    env: {
      ...(entry.rawConfig?.env || {}),
      FIGMA_API_KEY: finalToken,
    },
  };

  if (entry.status === 'disabled') {
    writeJsonAtomic(paths.disabledPath, { config: serverCfg });
  } else {
    const g = readGlobalConfigFile(paths);
    const nextObj = {
      ...g.rawObject,
      mcpServers: {
        ...(g.rawObject.mcpServers || {}),
        [FIGMA_SERVER_KEY]: serverCfg,
      },
    };
    const backupFile = backupGlobalConfig(paths, 'update_figma');
    writeJsonAtomic(paths.globalMcpPath, nextObj);
    const st = loadState(paths);
    if (!payload.keepToken && finalToken && finalToken !== entry.rawToken) {
      st.tokenMeta.createdAt = new Date().toISOString();
    }
    if (Number.isFinite(Number(payload.tokenExpiresDays)) && Number(payload.tokenExpiresDays) > 0) {
      st.tokenMeta.expiresDays = Number(payload.tokenExpiresDays);
    }
    saveState(paths, st);
    return { backupFile, status: 'enabled' };
  }

  const st = loadState(paths);
  if (Number.isFinite(Number(payload.tokenExpiresDays)) && Number(payload.tokenExpiresDays) > 0) {
    st.tokenMeta.expiresDays = Number(payload.tokenExpiresDays);
  }
  saveState(paths, st);
  return { backupFile: null, status: 'disabled' };
}

export function toggleFigmaServer(paths, enable) {
  const g = readGlobalConfigFile(paths);
  const disabled = readJsonSafe(paths.disabledPath, null);
  if (enable) {
    if (!disabled?.config) throw new Error('没有已暂停的 Figma MCP 配置可恢复');
    const nextObj = {
      ...g.rawObject,
      mcpServers: {
        ...(g.rawObject.mcpServers || {}),
        [FIGMA_SERVER_KEY]: disabled.config,
      },
    };
    const backupFile = backupGlobalConfig(paths, 'enable_figma');
    writeJsonAtomic(paths.globalMcpPath, nextObj);
    try { fs.unlinkSync(paths.disabledPath); } catch { /* ignore */ }
    return { enabled: true, backupFile };
  }

  const existing = g.rawObject.mcpServers?.[FIGMA_SERVER_KEY];
  if (!existing) throw new Error('全局配置中当前未启用 figma-developer-mcp');
  const nextServers = { ...g.rawObject.mcpServers };
  delete nextServers[FIGMA_SERVER_KEY];
  const backupFile = backupGlobalConfig(paths, 'disable_figma');
  writeJsonAtomic(paths.disabledPath, { config: existing });
  writeJsonAtomic(paths.globalMcpPath, { ...g.rawObject, mcpServers: nextServers });
  return { enabled: false, backupFile };
}

export function buildDashboardPayload(paths) {
  const entry = getFigmaServerEntry(paths);
  const state = loadState(paths);
  const cachedTools = loadCachedTools(paths);

  let daysUntilExpiry = null;
  if (state.tokenMeta?.createdAt && state.tokenMeta?.expiresDays) {
    const expMs = Date.parse(state.tokenMeta.createdAt) + state.tokenMeta.expiresDays * 86400_000;
    if (Number.isFinite(expMs)) {
      daysUntilExpiry = Math.ceil((expMs - Date.now()) / 86400_000);
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    serverKey: FIGMA_SERVER_KEY,
    status: entry.status,
    parseError: entry.parseError,
    hasToken: entry.hasToken,
    isPlaceholderToken: entry.isPlaceholderToken,
    tokenMasked: entry.tokenMasked,
    tokenMeta: {
      ...state.tokenMeta,
      daysUntilExpiry,
    },
    config: {
      command: entry.rawConfig?.command || 'node',
      binPath: entry.parsedArgs.binPath,
      format: entry.parsedArgs.format,
      imageDir: entry.parsedArgs.imageDir,
      proxy: entry.parsedArgs.proxy,
      noTelemetry: entry.parsedArgs.noTelemetry,
      skipImageDownloads: entry.parsedArgs.skipImageDownloads,
    },
    packageInfo: entry.pkgInfo,
    cachedTools,
    activeFileKey: state.activeFileKey,
    bookmarks: state.bookmarks,
    lastHealth: state.lastHealth,
    backups: listBackups(paths),
    paths: {
      globalMcpPath: paths.globalMcpPath,
      mcpCacheDir: paths.mcpCacheDir,
      installDir: entry.pkgInfo.installDir,
      binPath: entry.parsedArgs.binPath,
      backupsDir: paths.backupsDir,
      dataDir: paths.dataDir,
    },
    refreshRpcAvailable: Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN),
  };
}
