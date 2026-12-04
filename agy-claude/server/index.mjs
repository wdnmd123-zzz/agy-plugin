import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');

const APP_URI = 'ui://agy-claude/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

function parseArg(prefix, fallback) {
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const DATA_DIR = parseArg('--data-dir=', path.join(PLUGIN_ROOT, '.data'));
const RUNS_DIR = path.join(DATA_DIR, 'runs');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const CONVERSATION_CWDS_FILE = path.join(DATA_DIR, 'conversation-cwds.json');
const UI_HTML_PATH = process.env.CLAUDE_CODE_APP_HTML || path.join(PLUGIN_ROOT, 'ui', 'dist', 'app.html');

fs.mkdirSync(RUNS_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Claude Code CLI & ~/.claude/settings.json discovery (never reads secrets)
// ---------------------------------------------------------------------------

function findClaudeExecutable() {
  const candidates = [];
  if (process.platform === 'win32') {
    candidates.push(
      path.join(path.dirname(process.execPath), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
      'C:\\Program Files\\nodejs\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',
      path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
    );
  }
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      return { command: c, useShell: false };
    }
  }
  return { command: 'claude', useShell: process.platform === 'win32' };
}

function readClaudeUserSettings() {
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
  const fallbackModels = [
    { model: 'sonnet', label: 'Sonnet (Default)', description: 'Claude Code default model' },
    { model: 'opus', label: 'Opus', description: 'Most capable model alias' },
    { model: 'haiku', label: 'Haiku', description: 'Fast lightweight model alias' },
  ];

  try {
    if (!fs.existsSync(settingsPath)) {
      return { availableModels: fallbackModels, defaultModel: 'sonnet', defaultEffort: 'high', settingsFound: false };
    }
    const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    const modelSettings = raw.modelSettings || {};
    const options = Array.isArray(raw.modelPicker?.options) ? raw.modelPicker.options : [];
    const seen = new Set();
    const availableModels = [];

    const addModel = (modelId, label, description) => {
      if (!modelId || seen.has(modelId)) return;
      seen.add(modelId);
      const baseKey = modelId.replace(/\[[^\]]+\]$/, '');
      const eff = modelSettings[modelId]?.effortLevel || modelSettings[baseKey]?.effortLevel || null;
      availableModels.push({
        model: modelId,
        label: label || modelId,
        description: description || '',
        suggestedEffort: eff,
      });
    };

    const envDefault =
      raw.env?.ANTHROPIC_DEFAULT_SONNET_MODEL ||
      raw.env?.ANTHROPIC_DEFAULT_OPUS_MODEL ||
      raw.env?.ANTHROPIC_MODEL ||
      '';

    if (envDefault) {
      const match = options.find((o) => o?.model === envDefault);
      addModel(envDefault, match?.label || envDefault, match?.description || 'Default in ~/.claude/settings.json');
    }

    for (const opt of options) {
      if (opt && typeof opt.model === 'string') {
        addModel(opt.model, opt.label, opt.description);
      }
    }

    if (availableModels.length === 0) {
      return { availableModels: fallbackModels, defaultModel: raw.model || 'sonnet', defaultEffort: raw.effortLevel || 'high', settingsFound: true };
    }

    const defaultModel = envDefault || availableModels[0].model;
    const baseKey = defaultModel.replace(/\[[^\]]+\]$/, '');
    const defaultEffort =
      modelSettings[defaultModel]?.effortLevel ||
      modelSettings[baseKey]?.effortLevel ||
      raw.effortLevel ||
      'high';

    return { availableModels, defaultModel, defaultEffort, settingsFound: true };
  } catch {
    return { availableModels: fallbackModels, defaultModel: 'sonnet', defaultEffort: 'high', settingsFound: false };
  }
}

const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const VALID_MODES = new Set(['auto', 'acceptEdits', 'plan', 'manual', 'dontAsk', 'bypassPermissions']);

let discoveredSettings = readClaudeUserSettings();

function isPluginInternalDir(p) {
  if (!p) return true;
  const norm = path.resolve(p).toLowerCase();
  return norm.includes(path.join('.gemini', 'config', 'plugins').toLowerCase());
}

function loadConfig() {
  let saved = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    }
  } catch {
    saved = {};
  }
  const savedCwd = typeof saved.defaultCwd === 'string' ? saved.defaultCwd.trim() : '';
  const validSavedCwd = savedCwd && fs.existsSync(savedCwd) && !isPluginInternalDir(savedCwd) ? savedCwd : '';
  return {
    model: typeof saved.model === 'string' && saved.model.trim() ? saved.model.trim() : discoveredSettings.defaultModel,
    effort: VALID_EFFORTS.has(saved.effort) ? saved.effort : discoveredSettings.defaultEffort,
    permissionMode: VALID_MODES.has(saved.permissionMode) ? saved.permissionMode : 'auto',
    defaultCwd: validSavedCwd || os.homedir(),
    followConversationCwd: saved.followConversationCwd !== false,
  };
}

let currentConfig = loadConfig();

function saveConfig(patch) {
  const next = { ...currentConfig };
  if (typeof patch.model === 'string' && patch.model.trim()) next.model = patch.model.trim();
  if (typeof patch.effort === 'string' && VALID_EFFORTS.has(patch.effort)) next.effort = patch.effort;
  if (typeof patch.permissionMode === 'string' && VALID_MODES.has(patch.permissionMode)) {
    next.permissionMode = patch.permissionMode;
  }
  if (typeof patch.defaultCwd === 'string' && patch.defaultCwd.trim()) {
    next.defaultCwd = patch.defaultCwd.trim();
  }
  if (typeof patch.followConversationCwd === 'boolean') {
    next.followConversationCwd = patch.followConversationCwd;
  }
  currentConfig = next;
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(currentConfig, null, 2), 'utf8');
  return currentConfig;
}

// ---------------------------------------------------------------------------
// Antigravity conversation working directory tracking (populated by hooks/track-cwd.mjs)
// ---------------------------------------------------------------------------

let convCwdCache = { mtime: 0, latest: null, byConversation: {} };

function normalizeValidDir(p) {
  if (typeof p !== 'string' || !p.trim()) return '';
  try {
    const resolved = path.resolve(p.trim());
    if (!isPluginInternalDir(resolved) && fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      return resolved;
    }
  } catch {
    // ignore
  }
  return '';
}

function syncConversationCwds() {
  try {
    if (!fs.existsSync(CONVERSATION_CWDS_FILE)) return;
    const mtime = fs.statSync(CONVERSATION_CWDS_FILE).mtimeMs;
    if (mtime === convCwdCache.mtime) return;
    const raw = JSON.parse(fs.readFileSync(CONVERSATION_CWDS_FILE, 'utf8'));
    if (raw && typeof raw === 'object') {
      convCwdCache = {
        mtime,
        latest: raw.latest || null,
        byConversation: raw.byConversation && typeof raw.byConversation === 'object' ? raw.byConversation : {},
      };
      globalRevision += 1;
    }
  } catch {
    // ignore transient read error while hook is writing
  }
}

function recordConversationCwd(convId, rawCwd) {
  const cwd = normalizeValidDir(rawCwd);
  if (!cwd) return;
  syncConversationCwds();
  const prev = convId ? convCwdCache.byConversation?.[convId] : null;
  if (prev && prev.cwd === cwd) return;
  const now = Date.now();
  const byConversation = { ...(convCwdCache.byConversation || {}) };
  if (convId) {
    byConversation[convId] = { cwd, workspacePaths: [cwd], updatedAt: now };
  }
  const latest = { conversationId: convId || convCwdCache.latest?.conversationId || '', cwd, updatedAt: now };
  const store = { latest, byConversation };
  try {
    fs.writeFileSync(CONVERSATION_CWDS_FILE, JSON.stringify(store, null, 2), 'utf8');
    const mtime = fs.statSync(CONVERSATION_CWDS_FILE).mtimeMs;
    convCwdCache = { mtime, latest, byConversation };
    globalRevision += 1;
  } catch {
    // ignore
  }
}

function getRequestConversationId(req, extra) {
  const meta = req?.params?._meta || extra?._meta || {};
  const id = meta['antigravity.google/conversation_id'];
  return typeof id === 'string' ? id.trim() : '';
}

function resolveConfigForConversation(convId) {
  syncConversationCwds();
  const follow = currentConfig.followConversationCwd !== false;
  let conversationCwd = '';
  let cwdSource = 'manual';

  if (convId) {
    conversationCwd = normalizeValidDir(convCwdCache.byConversation?.[convId]?.cwd);
    if (follow && conversationCwd) {
      cwdSource = 'conversation';
    }
  } else {
    conversationCwd = normalizeValidDir(convCwdCache.latest?.cwd);
    if (follow && conversationCwd) {
      cwdSource = 'latest-conversation';
    }
  }

  const effectiveCwd = follow && conversationCwd ? conversationCwd : currentConfig.defaultCwd;
  return {
    ...currentConfig,
    effectiveCwd,
    conversationCwd: conversationCwd || '',
    cwdSource,
    conversationId: convId || null,
  };
}

// ---------------------------------------------------------------------------
// Native OS folder picker (Windows IFileDialog / macOS osascript / Linux zenity)
// ---------------------------------------------------------------------------

let activeDirPickPromise = null;

function runPickerCommand(command, args, envExtra = {}) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let child;
    try {
      child = spawn(command, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, ...envExtra },
      });
    } catch (err) {
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      reject(new Error('选择文件夹超时'));
    }, 300_000);
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function pickDirectoryNative(initialDir) {
  if (activeDirPickPromise) {
    return activeDirPickPromise;
  }
  const safeInitial = normalizeValidDir(initialDir) || '';
  const job = (async () => {
    if (process.platform === 'win32') {
      const scriptPath = path.join(PLUGIN_ROOT, 'scripts', 'pick-folder.ps1');
      if (!fs.existsSync(scriptPath)) {
        throw new Error('缺少目录选择脚本: scripts/pick-folder.ps1');
      }
      const { code, stdout, stderr } = await runPickerCommand(
        'powershell.exe',
        ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          AGY_PICK_INITIAL_DIR: safeInitial,
          AGY_PICK_TITLE: '选择工作目录',
        }
      );
      if (code !== 0) {
        throw new Error((stderr || stdout || `exit ${code}`).trim());
      }
      const line = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .pop();
      if (!line) return { canceled: true, path: '' };
      const parsed = JSON.parse(line);
      if (parsed.canceled || !parsed.path) return { canceled: true, path: '' };
      return { canceled: false, path: path.resolve(String(parsed.path)) };
    }

    if (process.platform === 'darwin') {
      const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const script = safeInitial
        ? `POSIX path of (choose folder with prompt "选择工作目录" default location POSIX file "${esc(safeInitial)}")`
        : 'POSIX path of (choose folder with prompt "选择工作目录")';
      const { code, stdout, stderr } = await runPickerCommand('osascript', ['-e', script]);
      if (code !== 0) {
        if (/User canceled|-128/i.test(stderr)) return { canceled: true, path: '' };
        throw new Error((stderr || `osascript exit ${code}`).trim());
      }
      const picked = stdout.trim().replace(/\/+$/, '') || '/';
      return { canceled: false, path: picked };
    }

    // Linux: try zenity, then kdialog
    const linuxAttempts = [
      ['zenity', ['--file-selection', '--directory', '--title=选择工作目录', ...(safeInitial ? [`--filename=${safeInitial}/`] : [])]],
      ['kdialog', ['--getexistingdirectory', safeInitial || os.homedir(), '--title', '选择工作目录']],
    ];
    let lastErr = null;
    for (const [cmd, args] of linuxAttempts) {
      try {
        const { code, stdout, stderr } = await runPickerCommand(cmd, args);
        if (code === 0 && stdout.trim()) {
          return { canceled: false, path: path.resolve(stdout.trim()) };
        }
        if (code === 1) {
          return { canceled: true, path: '' };
        }
        lastErr = new Error((stderr || `${cmd} exit ${code}`).trim());
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('当前系统未找到 zenity 或 kdialog 文件夹选择工具');
  })().finally(() => {
    activeDirPickPromise = null;
  });

  activeDirPickPromise = job;
  return job;
}

// ---------------------------------------------------------------------------
// Skills discovery, workspace context indexing & local file uploads
// ---------------------------------------------------------------------------

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MiB per file
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);
const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.next',
  '.nuxt',
  'dist',
  'build',
  'out',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.cache',
  'coverage',
  '.turbo',
  '.parcel-cache',
  '.svelte-kit',
  'bin',
  'obj',
]);

function parseFrontmatter(content) {
  const result = {};
  if (typeof content !== 'string') return result;
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return result;
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    let val = kv[2].trim();
    if (val === '>' || val === '>-' || val === '|' || val === '|-') {
      const chunks = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (/^[ \t]+/.test(lines[j])) {
          chunks.push(lines[j].trim());
          i = j;
        } else if (lines[j].trim() === '') {
          chunks.push('');
          i = j;
        } else {
          break;
        }
      }
      val = chunks.join(val.startsWith('|') ? '\n' : ' ').trim();
    } else if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

function extractFirstHeadingOrParagraph(content) {
  if (typeof content !== 'string') return '';
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const l of lines) {
    if (l.startsWith('#')) {
      return l.replace(/^#+\s*/, '').trim();
    }
    return l.slice(0, 140);
  }
  return '';
}

function scanSkillsDir(dirPath, source, seen, out) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
    const skillDir = path.join(dirPath, ent.name);
    const skillFile = path.join(skillDir, 'SKILL.md');
    if (!fs.existsSync(skillFile)) continue;
    try {
      const content = fs.readFileSync(skillFile, 'utf8');
      const fm = parseFrontmatter(content);
      if (String(fm['user-invocable'] || '').toLowerCase() === 'false') continue;
      const name = (fm.name || ent.name).trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const description = (fm.description || extractFirstHeadingOrParagraph(content) || '').replace(/\s+/g, ' ').trim();
      out.push({
        name,
        command: `/${name}`,
        description: truncateText(description, 160),
        source,
        filePath: skillFile,
      });
    } catch {
      // skip unreadable skill
    }
  }
}

function scanCommandsDir(baseDir, source, seen, out, prefix = '') {
  if (!baseDir || !fs.existsSync(baseDir)) return;
  let entries;
  try {
    entries = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const full = path.join(baseDir, ent.name);
    if (ent.isDirectory()) {
      const nextPrefix = prefix ? `${prefix}:${ent.name}` : ent.name;
      scanCommandsDir(full, source, seen, out, nextPrefix);
    } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
      const stem = ent.name.slice(0, -3);
      const name = prefix ? `${prefix}:${stem}` : stem;
      if (!name || seen.has(name)) continue;
      try {
        const content = fs.readFileSync(full, 'utf8');
        const fm = parseFrontmatter(content);
        if (String(fm['user-invocable'] || '').toLowerCase() === 'false') continue;
        const resolvedName = (fm.name || name).trim();
        if (!resolvedName || seen.has(resolvedName)) continue;
        seen.add(resolvedName);
        const description = (fm.description || extractFirstHeadingOrParagraph(content) || '').replace(/\s+/g, ' ').trim();
        out.push({
          name: resolvedName,
          command: `/${resolvedName}`,
          description: truncateText(description, 160),
          source,
          filePath: full,
        });
      } catch {
        // skip unreadable command
      }
    }
  }
}

function scanInstalledClaudePluginSkills(seen, out) {
  const pluginsRoot = path.join(os.homedir(), '.claude', 'plugins');
  const installedFile = path.join(pluginsRoot, 'installed_plugins.json');
  if (!fs.existsSync(installedFile)) return;
  try {
    const data = JSON.parse(fs.readFileSync(installedFile, 'utf8'));
    const pluginMap = data?.plugins && typeof data.plugins === 'object' ? data.plugins : data;
    if (!pluginMap || typeof pluginMap !== 'object') return;
    for (const val of Object.values(pluginMap)) {
      const installs = Array.isArray(val) ? val : [val];
      for (const inst of installs) {
        const installPath = inst?.installPath;
        if (!installPath || !fs.existsSync(installPath)) continue;
        scanSkillsDir(path.join(installPath, 'skills'), 'plugin', seen, out);
        scanCommandsDir(path.join(installPath, 'commands'), 'plugin', seen, out);
      }
    }
  } catch {
    // ignore plugin scan errors
  }
}

function discoverSkills(cwd) {
  const effCwd = (cwd && cwd.trim()) || currentConfig.defaultCwd || '';
  const seen = new Set();
  const skills = [];

  if (effCwd && fs.existsSync(effCwd)) {
    scanSkillsDir(path.join(effCwd, '.claude', 'skills'), 'project', seen, skills);
    scanCommandsDir(path.join(effCwd, '.claude', 'commands'), 'project', seen, skills);
  }

  const userClaudeDir = path.join(os.homedir(), '.claude');
  scanSkillsDir(path.join(userClaudeDir, 'skills'), 'user', seen, skills);
  scanCommandsDir(path.join(userClaudeDir, 'commands'), 'user', seen, skills);
  scanInstalledClaudePluginSkills(seen, skills);

  skills.sort((a, b) => a.name.localeCompare(b.name));

  // Built-in commands / bundled skills: prefer the list Claude Code itself reports in its
  // stream-json `init` event (authoritative, version-aware); fall back to a static list.
  const reported = getReportedClaude(effCwd);
  const builtinNames = reported ? reported.commands : FALLBACK_BUILTIN_COMMANDS;
  const terminalOnly = new Set(reported ? reported.terminal : FALLBACK_TERMINAL_ONLY);
  const builtins = [];
  for (const rawName of builtinNames) {
    const name = String(rawName || '').trim();
    if (!name || name.startsWith('__') || terminalOnly.has(name) || seen.has(name)) continue;
    seen.add(name);
    builtins.push({
      name,
      command: `/${name}`,
      description: BUILTIN_DESCRIPTIONS[name] || (reported?.skills?.has(name) ? 'Claude Code 内置 Skill' : 'Claude Code 内置命令'),
      source: 'builtin',
      ...(name === 'clear' ? { action: 'new', description: BUILTIN_DESCRIPTIONS.clear } : {}),
    });
  }
  builtins.sort((a, b) => a.name.localeCompare(b.name));
  skills.push(...builtins);

  // Refresh Claude's reported list in the background when stale (non-blocking).
  if (!reported || Date.now() - reported.ts > CLAUDE_PROBE_TTL_MS) {
    probeClaudeCommands(effCwd).catch(() => {});
  }

  return skills;
}

// ---- Claude Code built-in command discovery -------------------------------

const CLAUDE_PROBE_TTL_MS = 10 * 60 * 1000;
const FALLBACK_BUILTIN_COMMANDS = [
  'clear', 'compact', 'context', 'cost', 'usage', 'init', 'review', 'security-review',
  'model', 'effort', 'config', 'mcp', 'agents', 'rename', 'recap', 'goal', 'insights',
  'simplify', 'debug', 'batch', 'loop', 'verify', 'code-review', 'deep-research',
];
const FALLBACK_TERMINAL_ONLY = ['doctor', 'color', 'focus', 'reload-plugins'];
const BUILTIN_DESCRIPTIONS = {
  clear: '清空当前上下文，新建独立会话',
  compact: '压缩当前会话上下文以节省 token',
  context: '查看当前上下文占用情况',
  cost: '查看本次会话花费',
  usage: '查看用量与额度',
  init: '分析项目并生成 CLAUDE.md',
  review: '审查 Pull Request / 当前改动',
  'security-review': '对当前改动做安全审查',
  'code-review': '对代码改动做深入审查',
  simplify: '审查并精简最近改动的代码',
  debug: '协助排查并调试问题',
  batch: '拆分大型任务并批量并行执行',
  loop: '按间隔循环执行某个提示或命令',
  verify: '验证最近的改动是否正确',
  'deep-research': '深度调研并输出带来源的报告',
  dataviz: '生成数据可视化',
  'update-config': '通过对话修改 Claude Code 配置 (settings.json)',
  'fewer-permission-prompts': '根据历史记录减少权限确认弹窗',
  'claude-api': '构建/调试基于 Claude API 的应用',
  model: '查看或切换模型',
  effort: '查看或调整思考强度',
  config: '查看或修改配置',
  mcp: '管理 MCP 服务器',
  agents: '管理子 Agent',
  'list-agents': '列出可用的子 Agent',
  rename: '重命名当前会话',
  recap: '总结当前会话进展',
  goal: '设定并追踪目标',
  insights: '生成使用洞察报告',
  autocompact: '配置自动压缩上下文',
  'output-style': '切换输出风格',
  fast: '切换 Fast 模式',
  'reload-skills': '重新加载 Skill',
  'auto-mode-setup': '配置 Auto 模式',
  'team-onboarding': '团队上手引导',
  run: '运行工作流/技能',
  'workflow-authoring': '编写工作流',
  'plugin-authoring': '编写 Claude Code 插件',
  'run-skill-generator': '生成可运行的 Skill',
  'workflow-launch-exec': '启动工作流执行',
  heapdump: '导出堆快照用于诊断',
};

const claudeReportedCache = new Map(); // normalized cwd -> { ts, commands, skills:Set, terminal }
let lastReportedClaude = null;
const claudeProbeInflight = new Map();

function normCwdKey(cwd) {
  return String(cwd || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function getReportedClaude(cwd) {
  return claudeReportedCache.get(normCwdKey(cwd)) || lastReportedClaude || null;
}

function recordClaudeInit(obj, cwd) {
  if (!obj || !Array.isArray(obj.slash_commands)) return;
  const entry = {
    ts: Date.now(),
    commands: obj.slash_commands.filter((x) => typeof x === 'string'),
    skills: new Set(Array.isArray(obj.skills) ? obj.skills.filter((x) => typeof x === 'string') : []),
    terminal: Array.isArray(obj.terminal_slash_commands)
      ? obj.terminal_slash_commands.filter((x) => typeof x === 'string')
      : FALLBACK_TERMINAL_ONLY,
  };
  claudeReportedCache.set(normCwdKey(cwd || obj.cwd), entry);
  lastReportedClaude = entry;
  globalRevision += 1;
}

// Spawn `claude -p` just long enough to read its `init` event (emitted before any model
// request), then kill it. A local slash command is used as stdin so no model call is needed.
function probeClaudeCommands(cwd, force = false) {
  const key = normCwdKey(cwd);
  const cached = claudeReportedCache.get(key);
  if (!force && cached && Date.now() - cached.ts < CLAUDE_PROBE_TTL_MS) return Promise.resolve(cached);
  if (claudeProbeInflight.has(key)) return claudeProbeInflight.get(key);

  const p = new Promise((resolve) => {
    const cli = findClaudeExecutable();
    const workDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    let child;
    let done = false;
    let buf = '';
    const finish = (val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        if (child) {
          if (process.platform === 'win32' && child.pid) {
            spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
          } else {
            child.kill('SIGTERM');
          }
        }
      } catch {
        // ignore
      }
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 20000);
    try {
      child = spawn(cli.command, ['-p', '--output-format', 'stream-json', '--verbose'], {
        cwd: workDir,
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        shell: cli.useShell,
        env: { ...process.env },
      });
    } catch {
      finish(null);
      return;
    }
    child.on('error', () => finish(null));
    child.on('exit', () => finish(null));
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        try {
          const obj = JSON.parse(line);
          if (obj.type === 'system' && obj.subtype === 'init') {
            recordClaudeInit(obj, cwd);
            finish(claudeReportedCache.get(key) || lastReportedClaude);
            return;
          }
        } catch {
          // ignore non-JSON lines
        }
      }
    });
    try {
      child.stdin.on('error', () => {});
      child.stdin.end('/context', 'utf8');
    } catch {
      // ignore
    }
  }).finally(() => claudeProbeInflight.delete(key));

  claudeProbeInflight.set(key, p);
  return p;
}

const workspaceIndexCache = new Map(); // cwd -> { ts, items, truncated }

function indexWorkspace(cwd, forceRefresh = false) {
  const effCwd = (cwd && cwd.trim()) || currentConfig.defaultCwd || '';
  if (!effCwd || !fs.existsSync(effCwd)) {
    return { cwd: effCwd, items: [], truncated: false };
  }
  const resolvedRoot = path.resolve(effCwd);
  const cached = workspaceIndexCache.get(resolvedRoot);
  if (!forceRefresh && cached && Date.now() - cached.ts < 8000) {
    return { cwd: resolvedRoot, items: cached.items, truncated: cached.truncated };
  }

  const items = [];
  const maxItems = 2500;
  const maxDepth = 6;
  let truncated = false;

  const queue = [{ dir: resolvedRoot, rel: '', depth: 0 }];
  while (queue.length > 0 && items.length < maxItems) {
    const { dir, rel, depth } = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const ent of entries) {
      if (ent.name.startsWith('.') && ent.name !== '.claude' && ent.name !== '.env.example') {
        if (IGNORED_DIRS.has(ent.name)) continue;
      }
      if (ent.isDirectory() && IGNORED_DIRS.has(ent.name)) continue;
      const fullPath = path.join(dir, ent.name);
      const relPath = rel ? `${rel}/${ent.name}` : ent.name;
      const isDir = ent.isDirectory();
      const ext = isDir ? '' : path.extname(ent.name).toLowerCase();
      items.push({
        name: ent.name,
        relPath,
        path: fullPath,
        isDir,
        ext,
        isImage: IMAGE_EXTS.has(ext),
      });
      if (items.length >= maxItems) {
        truncated = true;
        break;
      }
      if (isDir && depth < maxDepth) {
        queue.push({ dir: fullPath, rel: relPath, depth: depth + 1 });
      }
    }
  }

  workspaceIndexCache.set(resolvedRoot, { ts: Date.now(), items, truncated });
  return { cwd: resolvedRoot, items, truncated };
}

function searchWorkspaceFiles(cwd, query = '', forceRefresh = false) {
  const { cwd: resolvedCwd, items, truncated } = indexWorkspace(cwd, forceRefresh);
  const q = String(query || '').trim().toLowerCase();
  let matched;
  if (!q) {
    // Prefer files near root first
    matched = [...items].sort((a, b) => {
      const da = a.relPath.split('/').length;
      const db = b.relPath.split('/').length;
      if (da !== db) return da - db;
      if (a.isDir !== b.isDir) return a.isDir ? 1 : -1;
      return a.relPath.localeCompare(b.relPath);
    });
  } else {
    const scored = [];
    for (const it of items) {
      const nameL = it.name.toLowerCase();
      const relL = it.relPath.toLowerCase();
      let score = -1;
      if (nameL === q) score = 0;
      else if (nameL.startsWith(q)) score = 1;
      else if (nameL.includes(q)) score = 2;
      else if (relL.includes(q)) score = 3;
      if (score >= 0) {
        scored.push({ it, score });
      }
    }
    scored.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (a.it.isDir !== b.it.isDir) return a.it.isDir ? 1 : -1;
      return a.it.relPath.length - b.it.relPath.length || a.it.relPath.localeCompare(b.it.relPath);
    });
    matched = scored.map((s) => s.it);
  }
  return {
    cwd: resolvedCwd,
    files: matched.slice(0, 60),
    total: items.length,
    truncated,
  };
}

function saveUploadedFile({ name, mimeType, base64 }) {
  if (!base64 || typeof base64 !== 'string') {
    throw new Error('缺少文件内容');
  }
  const cleanB64 = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const buf = Buffer.from(cleanB64, 'base64');
  if (buf.length === 0) {
    throw new Error('文件为空');
  }
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new Error(`文件超过 15MB 限制 (${(buf.length / 1024 / 1024).toFixed(1)}MB)`);
  }
  const rawName = path.basename(String(name || 'attachment')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  const safeName = rawName || 'attachment';
  const ext = path.extname(safeName).toLowerCase();
  const id = `up_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const storedName = `${id}_${safeName}`;
  const destPath = path.join(UPLOADS_DIR, storedName);
  fs.writeFileSync(destPath, buf);
  const isImage = Boolean((mimeType && mimeType.startsWith('image/')) || IMAGE_EXTS.has(ext));
  return {
    id,
    kind: 'upload',
    name: safeName,
    path: destPath,
    size: buf.length,
    mimeType: mimeType || '',
    isImage,
  };
}

function deleteUploadedFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return;
  const resolved = path.resolve(filePath);
  const uploadsRoot = path.resolve(UPLOADS_DIR);
  if (!resolved.startsWith(uploadsRoot + path.sep)) return;
  try {
    if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
  } catch {
    // ignore
  }
}

function normalizeAttachments(attachments) {
  if (!Array.isArray(attachments)) return [];
  const clean = [];
  for (const a of attachments) {
    if (!a || typeof a.path !== 'string' || !a.path.trim()) continue;
    const absPath = path.resolve(a.path.trim());
    if (!fs.existsSync(absPath)) continue;
    const ext = path.extname(absPath).toLowerCase();
    clean.push({
      id: typeof a.id === 'string' ? a.id : crypto.randomBytes(4).toString('hex'),
      kind: a.kind === 'upload' ? 'upload' : 'context',
      name: (typeof a.name === 'string' && a.name.trim()) || path.basename(absPath),
      relPath: typeof a.relPath === 'string' ? a.relPath : '',
      path: absPath,
      isDir: Boolean(a.isDir),
      isImage: Boolean(a.isImage || IMAGE_EXTS.has(ext)),
      size: typeof a.size === 'number' ? a.size : 0,
    });
  }
  return clean;
}

function buildEffectivePrompt(userPrompt, attachments) {
  const base = (userPrompt || '').trim();
  if (!attachments || attachments.length === 0) return base;
  const header = base || '请查看并分析以下附加的文件或上下文：';
  const lines = attachments.map((a) => {
    if (a.kind === 'upload') {
      const tag = a.isImage ? '上传图片（请使用 Read 工具查看图片内容）' : '上传文件';
      return `- [${tag}] ${a.name} → ${a.path}`;
    }
    const tag = a.isDir ? '工作区目录' : a.isImage ? '工作区图片（可用 Read 工具查看）' : '工作区文件';
    const label = a.relPath || a.name;
    return `- [${tag}] ${label} → ${a.path}`;
  });
  return `${header}\n\n<attached_context>\n${lines.join('\n')}\n</attached_context>`;
}

// ---------------------------------------------------------------------------
// Run store & live stream-json parser
// ---------------------------------------------------------------------------

/** @type {Map<string, any>} */
const runs = new Map();
/** @type {Map<string, import('node:child_process').ChildProcess>} */
const activeChildren = new Map();
/** @type {Map<string, Set<Function>>} */
const finishWaiters = new Map();
/** @type {Map<string, NodeJS.Timeout>} */
const saveTimers = new Map();

let globalRevision = 1;
let latestRunId = null;

function bumpRevision(run) {
  globalRevision += 1;
  if (run) run.revision = globalRevision;
}

function truncateText(text, maxLen = 4000) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen) + `\n... [已截断，共 ${text.length} 字符]`;
}

function persistRunNow(run) {
  const existing = saveTimers.get(run.id);
  if (existing) {
    clearTimeout(existing);
    saveTimers.delete(run.id);
  }
  try {
    const file = path.join(RUNS_DIR, `${run.id}.json`);
    const snapshot = { ...run, _streamBlocks: undefined };
    fs.writeFileSync(file, JSON.stringify(snapshot, null, 2), 'utf8');
  } catch {
    // ignore disk errors
  }
}

function schedulePersistRun(run) {
  if (saveTimers.has(run.id)) return;
  const t = setTimeout(() => {
    saveTimers.delete(run.id);
    persistRunNow(run);
  }, 800);
  saveTimers.set(run.id, t);
}

function loadPersistedRuns() {
  try {
    const files = fs.readdirSync(RUNS_DIR).filter((f) => f.endsWith('.json'));
    const loaded = [];
    for (const file of files) {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(RUNS_DIR, file), 'utf8'));
        if (data && data.id) {
          if (data.status === 'running') {
            data.status = 'stopped';
            data.liveStatus = '上次服务重启时已终止';
            data.finishedAt = data.finishedAt || Date.now();
          }
          data.revision = globalRevision;
          loaded.push(data);
        }
      } catch {
        // skip corrupted file
      }
    }
    loaded.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    for (const item of loaded.slice(0, 40)) {
      runs.set(item.id, item);
    }
    if (loaded.length > 0) {
      latestRunId = loaded[0].id;
    }
  } catch {
    // ignore
  }
}

loadPersistedRuns();

function extractToolSummary(name, input) {
  if (!input || typeof input !== 'object') return { summary: name, filePath: null };
  const filePath = input.file_path || input.path || input.notebook_path || null;
  if (name === 'Bash' || name === 'PowerShell') {
    const desc = input.description ? `${input.description} — ` : '';
    const cmd = typeof input.command === 'string' ? input.command.replace(/\s+/g, ' ').trim() : '';
    return { summary: truncateText(desc + cmd, 160), filePath: null };
  }
  if (name === 'Read' || name === 'Write' || name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') {
    return { summary: filePath ? String(filePath) : name, filePath: filePath ? String(filePath) : null };
  }
  if (name === 'Glob' || name === 'Grep') {
    const pat = input.pattern || input.query || '';
    const where = input.path ? ` in ${input.path}` : '';
    return { summary: truncateText(`${pat}${where}`, 140), filePath: null };
  }
  return { summary: truncateText(JSON.stringify(input), 140), filePath: filePath ? String(filePath) : null };
}

function recordModifiedFile(run, toolName, filePath) {
  if (!filePath) return;
  if (!['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(toolName)) return;
  const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(run.cwd || process.cwd(), filePath);
  if (!run.modifiedFiles.includes(resolved)) {
    run.modifiedFiles.push(resolved);
  }
}

function pushEvent(run, ev) {
  const seq = (run.events.length ? run.events[run.events.length - 1].seq : 0) + 1;
  const item = { seq, ts: Date.now(), ...ev };
  run.events.push(item);
  bumpRevision(run);
  schedulePersistRun(run);
  return item;
}

function handleStreamLine(run, line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let obj;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return;
  }

  if (obj.session_id && !run.sessionId) {
    run.sessionId = obj.session_id;
    bumpRevision(run);
  }

  // 1. System events
  if (obj.type === 'system') {
    if (obj.subtype === 'init') {
      recordClaudeInit(obj, run.cwd || obj.cwd);
      run.liveStatus = '会话已初始化，等待模型响应...';
      pushEvent(run, {
        kind: 'system',
        text: `已启动会话 (${obj.model || run.model}) · 目录 ${obj.cwd || run.cwd}`,
      });
    } else if (obj.subtype === 'status') {
      if (obj.status === 'requesting') {
        run.liveStatus = '正在请求模型...';
        bumpRevision(run);
      } else if (obj.status) {
        run.liveStatus = `状态: ${obj.status}`;
        bumpRevision(run);
      }
    }
    return;
  }

  // 2. Partial streaming events (real-time thinking/text/tool_use start)
  if (obj.type === 'stream_event' && obj.event) {
    const ev = obj.event;
    const msgId = obj.api_message_id || 'msg';

    if (ev.type === 'message_start') {
      run._streamBlocks = new Map();
      run.numTurns = (run.numTurns || 0) + 1;
      run.liveStatus = `第 ${run.numTurns} 轮推理中...`;
      bumpRevision(run);
      return;
    }

    if (ev.type === 'content_block_start' && ev.content_block) {
      const idx = ev.index ?? 0;
      const cb = ev.content_block;
      const key = `${msgId}:${idx}`;
      if (cb.type === 'thinking') {
        run.liveStatus = `第 ${run.numTurns} 轮 · 深度思考中...`;
        const item = pushEvent(run, {
          kind: 'thinking',
          blockKey: key,
          text: cb.thinking || '',
          done: false,
        });
        run._streamBlocks.set(key, item);
      } else if (cb.type === 'text') {
        run.liveStatus = `第 ${run.numTurns} 轮 · 输出回复中...`;
        const item = pushEvent(run, {
          kind: 'text',
          blockKey: key,
          text: cb.text || '',
          done: false,
        });
        run._streamBlocks.set(key, item);
      } else if (cb.type === 'tool_use') {
        run.liveStatus = `第 ${run.numTurns} 轮 · 准备调用 ${cb.name}...`;
        const item = pushEvent(run, {
          kind: 'tool_use',
          blockKey: key,
          toolUseId: cb.id || key,
          name: cb.name || 'Tool',
          summary: '正在生成参数...',
          inputJson: '',
          input: null,
          filePath: null,
          done: false,
        });
        run._streamBlocks.set(key, item);
      }
      return;
    }

    if (ev.type === 'content_block_delta' && ev.delta) {
      const idx = ev.index ?? 0;
      const key = `${msgId}:${idx}`;
      const item = run._streamBlocks?.get(key);
      if (!item) return;

      if (ev.delta.type === 'thinking_delta' && typeof ev.delta.thinking === 'string') {
        item.text += ev.delta.thinking;
        bumpRevision(run);
        schedulePersistRun(run);
      } else if (ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string') {
        item.text += ev.delta.text;
        bumpRevision(run);
        schedulePersistRun(run);
      } else if (ev.delta.type === 'input_json_delta' && typeof ev.delta.partial_json === 'string') {
        item.inputJson = (item.inputJson || '') + ev.delta.partial_json;
        if (item.inputJson.length < 300) {
          item.summary = truncateText(item.inputJson.replace(/\s+/g, ' '), 120);
        }
        bumpRevision(run);
      }
      return;
    }

    if (ev.type === 'content_block_stop') {
      const idx = ev.index ?? 0;
      const key = `${msgId}:${idx}`;
      const item = run._streamBlocks?.get(key);
      if (item) {
        item.done = true;
        if (item.kind === 'tool_use' && item.inputJson) {
          try {
            const parsed = JSON.parse(item.inputJson);
            item.input = parsed;
            const { summary, filePath } = extractToolSummary(item.name, parsed);
            item.summary = summary;
            item.filePath = filePath;
            recordModifiedFile(run, item.name, filePath);
            run.liveStatus = `执行 ${item.name}: ${truncateText(summary, 60)}`;
          } catch {
            // assistant event will reconcile
          }
          delete item.inputJson;
        }
        bumpRevision(run);
        schedulePersistRun(run);
      }
      return;
    }
    return;
  }

  // 3. Complete assistant message (reconciles blocks safely by toolUseId / kind, never overwriting a different block kind)
  if (obj.type === 'assistant' && Array.isArray(obj.message?.content)) {
    const msgId = obj.message.id || 'msg';
    const findStreamingByKind = (kind) => {
      if (!run._streamBlocks) return null;
      for (const [, item] of run._streamBlocks) {
        if (item.kind === kind && item.blockKey?.startsWith(`${msgId}:`)) {
          return item;
        }
      }
      return null;
    };
    const findToolById = (toolId) => {
      if (!toolId) return null;
      for (let i = run.events.length - 1; i >= 0; i--) {
        const e = run.events[i];
        if (e.kind === 'tool_use' && e.toolUseId === toolId) return e;
      }
      return null;
    };

    obj.message.content.forEach((cb, idx) => {
      const key = `${msgId}:${idx}`;
      const byKey = run._streamBlocks?.get(key);

      if (cb.type === 'thinking') {
        const existing = byKey?.kind === 'thinking' ? byKey : findStreamingByKind('thinking');
        if (existing) {
          if (cb.thinking && cb.thinking.length >= (existing.text || '').length) {
            existing.text = cb.thinking;
          }
          existing.done = true;
        } else if (cb.thinking) {
          pushEvent(run, { kind: 'thinking', blockKey: key, text: cb.thinking, done: true });
        }
      } else if (cb.type === 'text') {
        const existing = byKey?.kind === 'text' ? byKey : findStreamingByKind('text');
        if (existing) {
          if (cb.text && cb.text.length >= (existing.text || '').length) {
            existing.text = cb.text;
          }
          existing.done = true;
        } else if (cb.text) {
          pushEvent(run, { kind: 'text', blockKey: key, text: cb.text, done: true });
        }
      } else if (cb.type === 'tool_use') {
        const { summary, filePath } = extractToolSummary(cb.name, cb.input);
        recordModifiedFile(run, cb.name, filePath);
        run.liveStatus = `执行 ${cb.name}: ${truncateText(summary, 60)}`;
        const existing = findToolById(cb.id) || (byKey?.kind === 'tool_use' ? byKey : null);
        if (existing) {
          existing.toolUseId = cb.id || existing.toolUseId;
          existing.name = cb.name || existing.name;
          existing.input = cb.input;
          existing.summary = summary;
          existing.filePath = filePath;
          existing.done = true;
          delete existing.inputJson;
        } else {
          pushEvent(run, {
            kind: 'tool_use',
            blockKey: key,
            toolUseId: cb.id || key,
            name: cb.name || 'Tool',
            input: cb.input,
            summary,
            filePath,
            done: true,
          });
        }
      }
    });
    bumpRevision(run);
    schedulePersistRun(run);
    return;
  }

  // 4. User message carrying tool_result blocks
  if (obj.type === 'user' && Array.isArray(obj.message?.content)) {
    for (const cb of obj.message.content) {
      if (cb.type === 'tool_result') {
        let out = '';
        if (typeof cb.content === 'string') {
          out = cb.content;
        } else if (Array.isArray(cb.content)) {
          out = cb.content.map((p) => (typeof p === 'string' ? p : p.text || JSON.stringify(p))).join('\n');
        } else if (cb.content != null) {
          out = JSON.stringify(cb.content);
        }
        pushEvent(run, {
          kind: 'tool_result',
          toolUseId: cb.tool_use_id || '',
          isError: Boolean(cb.is_error),
          output: truncateText(out, 4000),
        });
      }
    }
    run.liveStatus = '已获取工具结果，继续推理...';
    bumpRevision(run);
    return;
  }

  // 5. Final result object (either type === 'result' or contains result/duration_ms/stop_reason)
  if (obj.type === 'result' || ('duration_api_ms' in obj && 'stop_reason' in obj)) {
    if (typeof obj.num_turns === 'number') run.numTurns = obj.num_turns;
    if (typeof obj.duration_ms === 'number') run.durationMs = obj.duration_ms;
    if (typeof obj.result === 'string' && obj.result.trim()) {
      run.resultText = obj.result;
    }
    if (obj.is_error) {
      run.isError = true;
      run.error = typeof obj.result === 'string' ? obj.result : 'Claude Code reported an error';
    }
    bumpRevision(run);
    schedulePersistRun(run);
  }
}

function notifyFinishWaiters(runId) {
  const set = finishWaiters.get(runId);
  if (!set) return;
  finishWaiters.delete(runId);
  for (const fn of set) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
}

function startRun({
  prompt,
  title,
  cwd,
  resumeSessionId,
  model,
  effort,
  permissionMode,
  source = 'antigravity',
  attachments = [],
}) {
  const effModel = (model && model.trim()) || currentConfig.model;
  const effEffort = (effort && VALID_EFFORTS.has(effort) ? effort : currentConfig.effort) || 'high';
  const effMode = (permissionMode && VALID_MODES.has(permissionMode) ? permissionMode : currentConfig.permissionMode) || 'auto';
  const effCwd = (cwd && cwd.trim()) || currentConfig.defaultCwd || process.cwd();
  if (cwd && cwd.trim() && fs.existsSync(cwd.trim()) && !isPluginInternalDir(cwd.trim()) && (isPluginInternalDir(currentConfig.defaultCwd) || currentConfig.defaultCwd === os.homedir())) {
    saveConfig({ defaultCwd: cwd.trim() });
  }

  const cleanAttachments = normalizeAttachments(attachments);
  const rawPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  const displayPrompt =
    rawPrompt || (cleanAttachments.length ? `查看附件：${cleanAttachments.map((a) => a.name).join('、')}` : '');
  const effectivePrompt = buildEffectivePrompt(rawPrompt, cleanAttachments);

  const runId = `run_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const autoTitle =
    (title && title.trim()) ||
    displayPrompt
      .replace(/^#+\s*/gm, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 48) ||
    'Claude Code 任务';

  const run = {
    id: runId,
    source,
    title: autoTitle,
    prompt: displayPrompt,
    attachments: cleanAttachments,
    cwd: effCwd,
    model: effModel,
    effort: effEffort,
    permissionMode: effMode,
    resumeFrom: resumeSessionId || null,
    sessionId: resumeSessionId || null,
    status: 'running',
    liveStatus: '正在启动 Claude Code...',
    createdAt: Date.now(),
    startedAt: Date.now(),
    finishedAt: null,
    durationMs: null,
    numTurns: 0,
    isError: false,
    error: null,
    resultText: '',
    modifiedFiles: [],
    events: [],
    revision: globalRevision + 1,
    _streamBlocks: new Map(),
  };

  runs.set(runId, run);
  latestRunId = runId;
  bumpRevision(run);
  persistRunNow(run);

  const cli = findClaudeExecutable();
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-mode',
    effMode,
  ];
  if (effModel && effModel !== 'default') {
    args.push('--model', effModel);
  }
  if (effEffort) {
    args.push('--effort', effEffort);
  }
  if (resumeSessionId) {
    args.push('--resume', resumeSessionId);
  }

  // Grant Claude Code access to any attached upload directory or external path
  const resolvedCwd = path.resolve(fs.existsSync(effCwd) ? effCwd : process.cwd());
  const extraDirs = new Set();
  for (const att of cleanAttachments) {
    const dir = att.isDir ? att.path : path.dirname(att.path);
    const normDir = path.resolve(dir);
    if (normDir !== resolvedCwd && !normDir.startsWith(resolvedCwd + path.sep)) {
      extraDirs.add(normDir);
    }
  }
  for (const dir of extraDirs) {
    args.push('--add-dir', dir);
  }

  let child;
  try {
    child = spawn(cli.command, args, {
      cwd: resolvedCwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: cli.useShell,
      env: { ...process.env },
    });
  } catch (err) {
    run.status = 'failed';
    run.isError = true;
    run.error = `启动 Claude Code 失败: ${err.message}`;
    run.liveStatus = '启动失败';
    run.finishedAt = Date.now();
    pushEvent(run, { kind: 'stderr', text: run.error });
    persistRunNow(run);
    notifyFinishWaiters(runId);
    return run;
  }

  activeChildren.set(runId, child);

  // Feed prompt via UTF-8 stdin cleanly
  try {
    child.stdin.write(effectivePrompt, 'utf8');
    child.stdin.end();
  } catch {
    // ignore
  }

  let stdoutBuf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk;
    let idx;
    while ((idx = stdoutBuf.indexOf('\n')) !== -1) {
      const line = stdoutBuf.slice(0, idx);
      stdoutBuf = stdoutBuf.slice(idx + 1);
      handleStreamLine(run, line);
    }
  });

  let stderrBuf = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk;
    let idx;
    while ((idx = stderrBuf.indexOf('\n')) !== -1) {
      const line = stderrBuf.slice(0, idx).trim();
      stderrBuf = stderrBuf.slice(idx + 1);
      if (!line) continue;
      if (line.includes('[claude-code:unrecognized_model]')) {
        // Custom model routing notice — harmless, skip scary error styling
        continue;
      }
      pushEvent(run, { kind: 'stderr', text: truncateText(line, 1200) });
    }
  });

  child.on('error', (err) => {
    activeChildren.delete(runId);
    if (run.status === 'running') {
      run.status = 'failed';
      run.isError = true;
      run.error = `进程异常: ${err.message}`;
      run.liveStatus = '进程异常';
      run.finishedAt = Date.now();
      run.durationMs = run.finishedAt - run.startedAt;
      pushEvent(run, { kind: 'stderr', text: run.error });
      persistRunNow(run);
      notifyFinishWaiters(runId);
    }
  });

  child.on('close', (code) => {
    activeChildren.delete(runId);
    if (stdoutBuf.trim()) {
      handleStreamLine(run, stdoutBuf);
      stdoutBuf = '';
    }
    // Mark any open streaming blocks as done
    for (const ev of run.events) {
      if (ev.done === false) ev.done = true;
    }
    // Extract fallback resultText from last assistant text event
    if (!run.resultText) {
      for (let i = run.events.length - 1; i >= 0; i--) {
        if (run.events[i].kind === 'text' && run.events[i].text?.trim()) {
          run.resultText = run.events[i].text.trim();
          break;
        }
      }
    }

    if (run.status === 'running') {
      run.finishedAt = Date.now();
      run.durationMs = run.durationMs || run.finishedAt - run.startedAt;
      if (code === 0 && !run.isError) {
        run.status = 'completed';
        run.liveStatus = '已完成';
      } else {
        run.status = 'failed';
        run.isError = true;
        run.error = run.error || `Claude Code 退出码 ${code}`;
        run.liveStatus = `执行失败 (exit ${code})`;
      }
      pushEvent(run, {
        kind: 'result',
        isError: run.status !== 'completed',
        numTurns: run.numTurns,
        durationMs: run.durationMs,
        text: run.status === 'completed' ? '任务执行完成' : run.error,
      });
    }
    bumpRevision(run);
    persistRunNow(run);
    notifyFinishWaiters(runId);
  });

  return run;
}

function stopRun(runId) {
  const run = runs.get(runId);
  if (!run) return { ok: false, message: `未找到任务 ${runId}` };
  const child = activeChildren.get(runId);
  if (run.status !== 'running' && !child) {
    return { ok: true, message: '任务已不在运行中', status: run.status };
  }
  run.status = 'stopped';
  run.liveStatus = '已手动停止';
  run.finishedAt = Date.now();
  run.durationMs = run.finishedAt - run.startedAt;
  pushEvent(run, { kind: 'system', text: '任务已被用户或编排器手动停止。' });

  if (child) {
    activeChildren.delete(runId);
    try {
      if (process.platform === 'win32' && child.pid) {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  }
  bumpRevision(run);
  persistRunNow(run);
  notifyFinishWaiters(runId);
  return { ok: true, message: '已停止任务', status: 'stopped' };
}

function deleteRun(runId) {
  const run = runs.get(runId);
  if (!run) return { ok: false };
  if (run.status === 'running') {
    stopRun(runId);
  }
  runs.delete(runId);
  try {
    const file = path.join(RUNS_DIR, `${runId}.json`);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    // ignore
  }
  if (latestRunId === runId) {
    const remaining = Array.from(runs.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    latestRunId = remaining[0]?.id || null;
  }
  globalRevision += 1;
  return { ok: true };
}

function summarizeRun(run) {
  return {
    id: run.id,
    source: run.source,
    title: run.title,
    cwd: run.cwd,
    model: run.model,
    effort: run.effort,
    permissionMode: run.permissionMode,
    sessionId: run.sessionId,
    status: run.status,
    liveStatus: run.liveStatus,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    durationMs: run.status === 'running' ? Date.now() - run.startedAt : run.durationMs,
    numTurns: run.numTurns,
    modifiedFiles: run.modifiedFiles,
    eventCount: run.events.length,
    revision: run.revision,
  };
}

function serializeFullRun(run) {
  if (!run) return null;
  return {
    ...summarizeRun(run),
    prompt: run.prompt,
    attachments: run.attachments || [],
    resumeFrom: run.resumeFrom,
    isError: run.isError,
    error: run.error,
    resultText: run.resultText,
    events: run.events.slice(-250),
  };
}

function listRunSummaries() {
  return Array.from(runs.values())
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 30)
    .map(summarizeRun);
}

async function waitForRun(runId, timeoutSec = 45) {
  const run = runs.get(runId);
  if (!run) return null;
  if (run.status !== 'running') return run;

  const clampedMs = Math.max(2, Math.min(55, Number(timeoutSec) || 45)) * 1000;
  await new Promise((resolve) => {
    let set = finishWaiters.get(runId);
    if (!set) {
      set = new Set();
      finishWaiters.set(runId, set);
    }
    const done = () => {
      clearTimeout(timer);
      set.delete(done);
      resolve();
    };
    const timer = setTimeout(done, clampedMs);
    set.add(done);
  });
  return runs.get(runId) || run;
}

// ---------------------------------------------------------------------------
// Plugin self-management: status + host-assisted restart (RefreshMcpServers)
// ---------------------------------------------------------------------------

const PLUGIN_STARTED_AT = Date.now();
const WATCHED_PLUGIN_FILES = [
  path.join(PLUGIN_ROOT, 'server', 'index.mjs'),
  path.join(PLUGIN_ROOT, 'ui', 'dist', 'app.html'),
];

function fileMtime(p) {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}

const loadedFileMtimes = new Map(WATCHED_PLUGIN_FILES.map((p) => [p, fileMtime(p)]));

function readPluginVersion() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8'));
    return typeof raw.version === 'string' ? raw.version : '';
  } catch {
    return '';
  }
}

// Namespaced as <plugin>_<server> by the host; "runner" is the key in mcp_config.json.
function hostServerName() {
  return process.env.AGY_CLAUDE_MCP_SERVER_NAME || `${path.basename(PLUGIN_ROOT)}_runner`;
}

function getPluginStatus() {
  const changed = WATCHED_PLUGIN_FILES.filter((p) => fileMtime(p) > (loadedFileMtimes.get(p) || 0));
  return {
    pid: process.pid,
    version: readPluginVersion(),
    serverName: hostServerName(),
    startedAt: PLUGIN_STARTED_AT,
    serverCodeChanged: changed.some((p) => p.endsWith('index.mjs')),
    uiChanged: changed.some((p) => p.endsWith('app.html')),
    uiMtime: fileMtime(WATCHED_PLUGIN_FILES[1]),
    activeRuns: activeChildren.size,
    canHostRestart: Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN),
  };
}

// Ask the Antigravity language server (documented RefreshMcpServers RPC) to restart just this
// MCP server. Uses only the address/CSRF token the host itself put in our environment. The call
// is deferred so this tool result reaches the panel before the process is replaced.
function scheduleHostRestart() {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const token = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !token) {
    return { scheduled: false, reason: '宿主未向服务进程提供刷新接口凭据（ANTIGRAVITY_LS_ADDRESS / CSRF）' };
  }
  let hostname = addr;
  let port = 80;
  const m = addr.match(/^(?:https?:\/\/)?([^/:]+)(?::(\d+))?/);
  if (m) {
    hostname = m[1];
    port = m[2] ? Number(m[2]) : 80;
  }
  const body = JSON.stringify({ serverName: hostServerName() });
  setTimeout(() => {
    const req = http.request(
      {
        hostname,
        port,
        method: 'POST',
        path: '/exa.language_server_pb.LanguageServerService/RefreshMcpServers',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'x-codeium-csrf-token': token,
        },
        timeout: 15000,
      },
      (res) => {
        res.resume();
        if (res.statusCode && res.statusCode >= 400) {
          process.stderr.write(`[agy-claude] RefreshMcpServers HTTP ${res.statusCode}\n`);
        }
      }
    );
    req.on('error', (err) => process.stderr.write(`[agy-claude] RefreshMcpServers failed: ${err.message}\n`));
    req.end(body);
  }, 400);
  return { scheduled: true, serverName: hostServerName() };
}

// ---------------------------------------------------------------------------
// MCP Server definition
// ---------------------------------------------------------------------------

const server = new Server(
  {
    name: 'agy-claude-runner',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

const PANE_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'agy-claude' },
      { type: 'global', title: 'agy-claude' },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ['app'] },
};

const MODEL_ONLY_META = {
  ui: { visibility: ['model'] },
};

const TOOLS = [
  {
    name: 'open_claude_panel',
    title: 'agy-claude',
    description:
      'Open or refresh the interactive Claude Code control & live monitor panel (model/effort/permission selector + live execution stream). All parameters are optional.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string', description: 'Optional run ID to focus in the panel.' },
      },
    },
    _meta: PANE_META,
  },
  {
    name: 'claude_start_task',
    title: 'Start Claude Code Task',
    description:
      'Start a Claude Code execution task asynchronously using the model, effort, and permission mode selected in the Claude Code UI panel (unless explicitly overridden). Returns immediately with runId and updates the live side-pane UI so the user can watch Claude Code work in real time. Follow up with claude_wait_task to await completion.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Clear, structured task instructions, constraints, and acceptance criteria for Claude Code.',
        },
        title: {
          type: 'string',
          description: 'Short human-readable task title shown in the Claude Code panel.',
        },
        cwd: {
          type: 'string',
          description: 'Working directory absolute path for Claude Code. Defaults to panel setting or current workspace.',
        },
        resumeSessionId: {
          type: 'string',
          description: 'Optional Claude Code sessionId to resume (--resume) in the same conversation context.',
        },
        model: {
          type: 'string',
          description: 'Optional model override. Omit to respect the user selection in the Claude Code UI panel.',
        },
        effort: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'xhigh', 'max'],
          description: 'Optional effort override. Omit to respect the user selection in the Claude Code UI panel.',
        },
        permissionMode: {
          type: 'string',
          enum: ['auto', 'acceptEdits', 'plan', 'manual', 'dontAsk', 'bypassPermissions'],
          description: 'Optional permission mode override. Omit to respect the user selection in the Claude Code UI panel.',
        },
      },
      required: ['prompt'],
    },
    _meta: MODEL_ONLY_META,
  },
  {
    name: 'claude_wait_task',
    title: 'Wait for Claude Code Task',
    description:
      'Wait up to timeoutSec seconds (default 45, max 55) for a running Claude Code task to complete, returning its latest status, sessionId, modifiedFiles, recent steps, and final result. If status is still "running", call this tool again.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string', description: 'The runId returned by claude_start_task.' },
        timeoutSec: {
          type: 'number',
          description: 'Max seconds to wait before returning a progress checkpoint (2-55, default 45).',
        },
      },
      required: ['runId'],
    },
    _meta: MODEL_ONLY_META,
  },
  {
    name: 'claude_stop_task',
    title: 'Stop Claude Code Task',
    description: 'Stop a currently running Claude Code task cleanly.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string', description: 'The runId to stop.' },
      },
      required: ['runId'],
    },
    _meta: MODEL_ONLY_META,
  },
  {
    name: 'claude_get_config',
    title: 'Get Claude Code Panel Config',
    description:
      'Get the active model, effort level, permission mode, defaultCwd, and available models currently configured in the Claude Code UI panel.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    _meta: MODEL_ONLY_META,
  },
  // ---------------- App-only tools ----------------
  {
    name: 'app_get_state',
    title: 'App Get State',
    description: 'Fetch current config, available models, run list, and active run events for the MCP App UI.',
    inputSchema: {
      type: 'object',
      properties: {
        selectedRunId: { type: 'string' },
        knownRevision: { type: 'number' },
        knownCwd: { type: 'string' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_save_config',
    title: 'App Save Config',
    description: 'Persist model, effort, permissionMode, defaultCwd, and followConversationCwd selected in the UI.',
    inputSchema: {
      type: 'object',
      properties: {
        model: { type: 'string' },
        effort: { type: 'string' },
        permissionMode: { type: 'string' },
        defaultCwd: { type: 'string' },
        followConversationCwd: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_pick_directory',
    title: 'App Pick Directory',
    description: 'Open native OS folder picker dialog and save the chosen working directory.',
    inputSchema: {
      type: 'object',
      properties: {
        initialDir: { type: 'string' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_start_run',
    title: 'App Start Run',
    description: 'Start or resume a Claude Code run directly from the UI panel.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        title: { type: 'string' },
        cwd: { type: 'string' },
        resumeSessionId: { type: 'string' },
        attachments: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              kind: { type: 'string' },
              name: { type: 'string' },
              relPath: { type: 'string' },
              path: { type: 'string' },
              isDir: { type: 'boolean' },
              isImage: { type: 'boolean' },
              size: { type: 'number' },
            },
          },
        },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_stop_run',
    title: 'App Stop Run',
    description: 'Stop a running Claude Code task from the UI panel.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string' },
      },
      required: ['runId'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_delete_run',
    title: 'App Delete Run',
    description: 'Delete a run from history.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string' },
      },
      required: ['runId'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_get_plugin_status',
    title: 'App Get Plugin Status',
    description: 'Report MCP server process info and whether on-disk plugin files changed since start.',
    inputSchema: { type: 'object', properties: {} },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_refresh_plugin',
    title: 'App Refresh Plugin',
    description:
      'Reload models/skills, then ask the Antigravity host to restart this MCP server so updated plugin code takes effect.',
    inputSchema: {
      type: 'object',
      properties: {
        restartServer: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_get_ui_html',
    title: 'App Get UI HTML',
    description: 'Return the latest built app HTML from disk so the running panel can hot-reload itself.',
    inputSchema: { type: 'object', properties: {} },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_reload_models',
    title: 'App Reload Models',
    description: 'Reload available models from ~/.claude/settings.json.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_list_skills',
    title: 'App List Skills',
    description: 'Discover usable Claude Code skills and slash commands from project and user directories.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string' },
        refresh: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_list_workspace_files',
    title: 'App List Workspace Files',
    description: 'Search workspace files and directories for adding context.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string' },
        query: { type: 'string' },
        refresh: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_upload_file',
    title: 'App Upload File',
    description: 'Save a locally uploaded file or pasted image into the plugin uploads folder.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        mimeType: { type: 'string' },
        base64: { type: 'string' },
      },
      required: ['name', 'base64'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_delete_upload',
    title: 'App Delete Upload',
    description: 'Remove an uploaded temporary file from the plugin uploads folder.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
      },
      required: ['path'],
    },
    _meta: APP_ONLY_META,
  },
];

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'Claude Code Panel',
      description: 'Interactive Claude Code control & live execution monitor UI.',
      mimeType: APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
  if (req.params.uri !== APP_URI) {
    throw new Error(`Unknown resource: ${req.params.uri}`);
  }
  let html;
  if (fs.existsSync(UI_HTML_PATH)) {
    html = fs.readFileSync(UI_HTML_PATH, 'utf8');
  } else {
    html = `<!doctype html><html><body style="font-family:sans-serif;padding:16px"><h3>Claude Code UI 尚未构建</h3><p>缺少文件: ${UI_HTML_PATH}</p></body></html>`;
  }
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: html,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

function buildUiPayload(selectedRunId, convId = '') {
  const resolvedConfig = resolveConfigForConversation(convId);
  const targetId = (selectedRunId && runs.has(selectedRunId) ? selectedRunId : latestRunId) || null;
  const activeRun = targetId ? serializeFullRun(runs.get(targetId)) : null;
  return {
    revision: globalRevision,
    config: resolvedConfig,
    availableModels: discoveredSettings.availableModels,
    skills: discoverSkills(resolvedConfig.effectiveCwd),
    runs: listRunSummaries(),
    activeRun,
    latestRunId,
  };
}

server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
  const name = req.params.name;
  const args = req.params.arguments || {};
  const convId = getRequestConversationId(req, extra);

  if (name === 'open_claude_panel') {
    discoveredSettings = readClaudeUserSettings();
    const payload = buildUiPayload(args.runId, convId);
    const activeText = payload.activeRun
      ? `当前任务: ${payload.activeRun.title} (${payload.activeRun.status})`
      : '当前无活动任务';
    return {
      content: [
        {
          type: 'text',
          text: `Claude Code 面板已就绪。模型: ${payload.config.model} | 思考强度: ${payload.config.effort} | 权限模式: ${payload.config.permissionMode} | 目录: ${payload.config.effectiveCwd} | ${activeText}`,
        },
      ],
      structuredContent: payload,
    };
  }

  if (name === 'claude_get_config') {
    discoveredSettings = readClaudeUserSettings();
    const resolvedConfig = resolveConfigForConversation(convId);
    const data = {
      config: resolvedConfig,
      availableModels: discoveredSettings.availableModels,
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      structuredContent: data,
    };
  }

  if (name === 'claude_start_task') {
    if (!args.prompt || typeof args.prompt !== 'string') {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Missing required argument: prompt' }],
      };
    }
    if (args.cwd && convId) {
      recordConversationCwd(convId, args.cwd);
    }
    const resolvedConfig = resolveConfigForConversation(convId);
    const run = startRun({
      prompt: args.prompt,
      title: args.title,
      cwd: args.cwd || resolvedConfig.effectiveCwd,
      resumeSessionId: args.resumeSessionId,
      model: args.model,
      effort: args.effort,
      permissionMode: args.permissionMode,
      source: 'antigravity',
    });
    const payload = buildUiPayload(run.id, convId);
    return {
      content: [
        {
          type: 'text',
          text: `已派发任务给 Claude Code（runId: ${run.id}，模型: ${run.model}，思考强度: ${run.effort}，权限模式: ${run.permissionMode}，目录: ${run.cwd}）。用户可在 Claude Code 侧边栏实时查看执行过程。请调用 claude_wait_task(runId="${run.id}") 等待完成。`,
        },
      ],
      structuredContent: payload,
    };
  }

  if (name === 'claude_wait_task') {
    const runId = args.runId;
    if (!runId || !runs.has(runId)) {
      return {
        isError: true,
        content: [{ type: 'text', text: `未找到任务: ${runId}` }],
      };
    }
    const run = await waitForRun(runId, args.timeoutSec ?? 45);
    const recentTools = run.events
      .filter((e) => e.kind === 'tool_use')
      .slice(-8)
      .map((e) => `${e.name}: ${e.summary}`);

    const summaryObj = {
      runId: run.id,
      status: run.status,
      liveStatus: run.liveStatus,
      sessionId: run.sessionId,
      model: run.model,
      effort: run.effort,
      permissionMode: run.permissionMode,
      numTurns: run.numTurns,
      elapsedMs: run.status === 'running' ? Date.now() - run.startedAt : run.durationMs,
      modifiedFiles: run.modifiedFiles,
      recentTools,
      error: run.error,
      resultText: run.status === 'running' ? '' : truncateText(run.resultText, 6000),
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(summaryObj, null, 2) }],
      structuredContent: summaryObj,
    };
  }

  if (name === 'claude_stop_task') {
    const res = stopRun(args.runId);
    return {
      content: [{ type: 'text', text: JSON.stringify(res) }],
      structuredContent: res,
    };
  }

  // ---------------- App-only handlers ----------------
  if (name === 'app_get_state') {
    const resolvedConfig = resolveConfigForConversation(convId);
    const targetId = args.selectedRunId || latestRunId;
    const anyRunning = Array.from(runs.values()).some((r) => r.status === 'running');
    const cwdSame = !args.knownCwd || args.knownCwd === resolvedConfig.effectiveCwd;
    if (
      typeof args.knownRevision === 'number' &&
      args.knownRevision === globalRevision &&
      !anyRunning &&
      cwdSame &&
      (!args.selectedRunId || args.selectedRunId === targetId)
    ) {
      return {
        content: [{ type: 'text', text: 'unchanged' }],
        structuredContent: { unchanged: true, revision: globalRevision },
      };
    }
    const payload = buildUiPayload(args.selectedRunId, convId);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: payload,
    };
  }

  if (name === 'app_save_config') {
    const prevEffective = resolveConfigForConversation(convId).effectiveCwd;
    saveConfig(args);
    const resolvedConfig = resolveConfigForConversation(convId);
    if (resolvedConfig.effectiveCwd !== prevEffective) {
      workspaceIndexCache.clear();
    }
    globalRevision += 1;
    return {
      content: [{ type: 'text', text: 'saved' }],
      structuredContent: {
        config: resolvedConfig,
        skills: discoverSkills(resolvedConfig.effectiveCwd),
        revision: globalRevision,
      },
    };
  }

  if (name === 'app_pick_directory') {
    const baseCwd = args.initialDir || resolveConfigForConversation(convId).effectiveCwd;
    try {
      const picked = await pickDirectoryNative(baseCwd);
      if (picked.canceled || !picked.path) {
        return {
          content: [{ type: 'text', text: 'canceled' }],
          structuredContent: { canceled: true },
        };
      }
      const prevEffective = resolveConfigForConversation(convId).effectiveCwd;
      saveConfig({ defaultCwd: picked.path, followConversationCwd: false });
      const resolvedConfig = resolveConfigForConversation(convId);
      if (resolvedConfig.effectiveCwd !== prevEffective) {
        workspaceIndexCache.clear();
      }
      globalRevision += 1;
      return {
        content: [{ type: 'text', text: picked.path }],
        structuredContent: {
          canceled: false,
          path: picked.path,
          config: resolvedConfig,
          skills: discoverSkills(resolvedConfig.effectiveCwd),
          revision: globalRevision,
        },
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `打开文件夹选择器失败: ${err?.message || err}` }],
      };
    }
  }

  if (name === 'app_start_run') {
    const promptStr = typeof args.prompt === 'string' ? args.prompt.trim() : '';
    const attachments = Array.isArray(args.attachments) ? args.attachments : [];
    if (!promptStr && attachments.length === 0) {
      return {
        isError: true,
        content: [{ type: 'text', text: '请输入任务内容或添加附件' }],
      };
    }
    const resolvedConfig = resolveConfigForConversation(convId);
    const run = startRun({
      prompt: promptStr,
      title: args.title,
      cwd: args.cwd || resolvedConfig.effectiveCwd,
      resumeSessionId: args.resumeSessionId,
      attachments,
      source: 'user',
    });
    const payload = buildUiPayload(run.id, convId);
    return {
      content: [{ type: 'text', text: 'started' }],
      structuredContent: payload,
    };
  }

  if (name === 'app_stop_run') {
    stopRun(args.runId);
    const payload = buildUiPayload(args.runId, convId);
    return {
      content: [{ type: 'text', text: 'stopped' }],
      structuredContent: payload,
    };
  }

  if (name === 'app_delete_run') {
    deleteRun(args.runId);
    const payload = buildUiPayload(null, convId);
    return {
      content: [{ type: 'text', text: 'deleted' }],
      structuredContent: payload,
    };
  }

  if (name === 'app_get_plugin_status') {
    const status = getPluginStatus();
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { status },
    };
  }

  if (name === 'app_refresh_plugin') {
    // 1) Always refresh in-process data (models, Claude commands/skills).
    discoveredSettings = readClaudeUserSettings();
    workspaceIndexCache.clear();
    const resolvedConfig = resolveConfigForConversation(convId);
    await probeClaudeCommands(resolvedConfig.effectiveCwd, true).catch(() => null);
    globalRevision += 1;
    // 2) Optionally ask the host to restart this server process.
    const status = getPluginStatus();
    const restart = args.restartServer === false ? { scheduled: false, reason: 'skipped' } : scheduleHostRestart();
    return {
      content: [{ type: 'text', text: restart.scheduled ? 'restarting' : 'reloaded' }],
      structuredContent: { status, restart },
    };
  }

  if (name === 'app_get_ui_html') {
    if (!fs.existsSync(UI_HTML_PATH)) {
      return {
        isError: true,
        content: [{ type: 'text', text: `未找到界面文件: ${UI_HTML_PATH}` }],
      };
    }
    try {
      const html = fs.readFileSync(UI_HTML_PATH, 'utf8');
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { html, uiMtime: fileMtime(UI_HTML_PATH) },
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `读取界面文件失败: ${err?.message || err}` }],
      };
    }
  }

  if (name === 'app_reload_models') {
    discoveredSettings = readClaudeUserSettings();
    globalRevision += 1;
    const payload = buildUiPayload(null, convId);
    return {
      content: [{ type: 'text', text: 'reloaded' }],
      structuredContent: payload,
    };
  }

  if (name === 'app_list_skills') {
    const skillsCwd = args.cwd || resolveConfigForConversation(convId).effectiveCwd;
    // Wait for Claude's own command list (cached unless refresh requested); never fail on probe errors.
    await probeClaudeCommands(skillsCwd, Boolean(args.refresh)).catch(() => null);
    const skills = discoverSkills(skillsCwd);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { skills },
    };
  }

  if (name === 'app_list_workspace_files') {
    const res = searchWorkspaceFiles(
      args.cwd || resolveConfigForConversation(convId).effectiveCwd,
      args.query || '',
      Boolean(args.refresh)
    );
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: res,
    };
  }

  if (name === 'app_upload_file') {
    try {
      const saved = saveUploadedFile({
        name: args.name,
        mimeType: args.mimeType,
        base64: args.base64,
      });
      return {
        content: [{ type: 'text', text: 'uploaded' }],
        structuredContent: { file: saved },
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: err?.message || '上传失败' }],
      };
    }
  }

  if (name === 'app_delete_upload') {
    deleteUploadedFile(args.path);
    return {
      content: [{ type: 'text', text: 'deleted' }],
      structuredContent: { ok: true },
    };
  }

  return {
    isError: true,
    content: [{ type: 'text', text: `Unknown tool: ${name}` }],
  };
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`claude-code-runner fatal: ${err?.stack || err}\n`);
  process.exit(1);
});
