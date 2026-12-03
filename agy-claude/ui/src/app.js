import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

const EFFORTS = [
  { id: 'low', label: '低' },
  { id: 'medium', label: '中' },
  { id: 'high', label: '高' },
  { id: 'xhigh', label: '极高' },
  { id: 'max', label: '最大' },
];

const MODES = [
  { id: 'auto', icon: '⚡', label: '自动模式', desc: '全自动执行命令与编辑，适合与 Antigravity 联动' },
  { id: 'acceptEdits', icon: '✏️', label: '自动改文件', desc: '自动批准文件修改，命令受限' },
  { id: 'plan', icon: '📋', label: '仅规划模式', desc: '只分析与出方案，不修改文件' },
  { id: 'manual', icon: '🛡️', label: '手动确认', desc: '需要权限确认的操作会被拦截' },
  { id: 'dontAsk', icon: '🔒', label: '仅白名单', desc: '不询问，仅允许已配置白名单' },
  { id: 'bypassPermissions', icon: '🚀', label: '跳过权限', desc: '跳过所有权限检查（仅限受控环境）' },
];

const TOOL_ICONS = {
  Write: '📝',
  Edit: '✏️',
  MultiEdit: '✏️',
  NotebookEdit: '📓',
  Read: '📖',
  Bash: '💻',
  PowerShell: '💻',
  Glob: '🗂️',
  Grep: '🔍',
  Task: '🤖',
  WebFetch: '🌐',
  WebSearch: '🌐',
};

const state = {
  revision: 0,
  config: { model: '', effort: 'xhigh', permissionMode: 'auto', defaultCwd: '' },
  availableModels: [],
  runs: [],
  activeRun: null,
  selectedRunId: null,
  isNewDraft: false,
  historyOpen: false,
  openPopover: null, // 'model' | 'mode' | null
  expandedThinking: new Set(),
  expandedTools: new Set(),
  promptExpanded: false,
  pollInFlight: false,
  pollTimer: null,
  stickToBottom: true,
};

const els = {
  liveStatusPill: document.getElementById('liveStatusPill'),
  liveStatusText: document.getElementById('liveStatusText'),
  btnHistory: document.getElementById('btnHistory'),
  runCount: document.getElementById('runCount'),
  btnNew: document.getElementById('btnNew'),
  historyDrawer: document.getElementById('historyDrawer'),
  toast: document.getElementById('toast'),
  runStrip: document.getElementById('runStrip'),
  runSourceTag: document.getElementById('runSourceTag'),
  runTurnsChip: document.getElementById('runTurnsChip'),
  runFilesRow: document.getElementById('runFilesRow'),
  timeline: document.getElementById('timeline'),
  modelPopover: document.getElementById('modelPopover'),
  modelList: document.getElementById('modelList'),
  btnReloadModels: document.getElementById('btnReloadModels'),
  effortLabelText: document.getElementById('effortLabelText'),
  effortDots: document.getElementById('effortDots'),
  modePopover: document.getElementById('modePopover'),
  modeList: document.getElementById('modeList'),
  extraPopover: document.getElementById('extraPopover'),
  slashPopover: document.getElementById('slashPopover'),
  slashList: document.getElementById('slashList'),
  btnExtra: document.getElementById('btnExtra'),
  btnSlash: document.getElementById('btnSlash'),
  resumeWrap: document.getElementById('resumeWrap'),
  chkResume: document.getElementById('chkResume'),
  resumeLabel: document.getElementById('resumeLabel'),
  cwdInput: document.getElementById('cwdInput'),
  promptInput: document.getElementById('promptInput'),
  btnModelPicker: document.getElementById('btnModelPicker'),
  selectedModelText: document.getElementById('selectedModelText'),
  selectedEffortText: document.getElementById('selectedEffortText'),
  btnModePicker: document.getElementById('btnModePicker'),
  selectedModeIcon: document.getElementById('selectedModeIcon'),
  selectedModeText: document.getElementById('selectedModeText'),
  actionBtnWrap: document.getElementById('actionBtnWrap'),
};

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.toast.classList.remove('show'), 2200);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDuration(ms) {
  if (!ms || ms < 0) return '0s';
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

function renderSimpleMarkdown(text) {
  const escaped = escapeHtml(text || '');
  // Fenced code blocks
  let html = escaped.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, _lang, code) => `<pre><code>${code}</code></pre>`);
  // Inline code
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Bold
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  return html;
}

function toFileUri(filePath) {
  if (!filePath) return null;
  const normalized = String(filePath).replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(normalized)) {
    return 'file:///' + encodeURI(normalized);
  }
  if (normalized.startsWith('/')) {
    return 'file://' + encodeURI(normalized);
  }
  return null;
}

function baseName(filePath) {
  if (!filePath) return '';
  const parts = String(filePath).split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

function effortLabel(id) {
  return EFFORTS.find((e) => e.id === id)?.label || id || '高';
}

function modeInfo(id) {
  return MODES.find((m) => m.id === id) || MODES[0];
}

// Track user scroll position so auto-scroll doesn't fight manual reading
els.timeline.addEventListener('scroll', () => {
  const el = els.timeline;
  state.stickToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
});

// ---------------------------------------------------------------------------
// MCP App SDK setup
// ---------------------------------------------------------------------------

const app = new App({ name: 'agy-claude', version: '1.0.0' }, {});

async function openWorkspaceFile(filePath) {
  const uri = toFileUri(filePath);
  if (!uri) {
    showToast('无法解析文件路径');
    return;
  }
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      },
      z.object({ isError: z.boolean().optional() }).passthrough()
    );
    if (res?.isError) {
      showToast('当前视图不支持直接打开文件');
    }
  } catch {
    showToast('已复制路径: ' + baseName(filePath));
  }
}

async function callServer(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  return res?.structuredContent ?? null;
}

function applyPayload(payload, { autoFocusLatest = false } = {}) {
  if (!payload || payload.unchanged) {
    if (payload?.revision) state.revision = payload.revision;
    updateLiveClock();
    return;
  }
  if (typeof payload.revision === 'number') state.revision = payload.revision;
  if (payload.config) state.config = payload.config;
  if (Array.isArray(payload.availableModels)) state.availableModels = payload.availableModels;
  if (Array.isArray(payload.runs)) state.runs = payload.runs;

  // If a brand-new running task appeared (e.g. Antigravity just dispatched one!), auto-focus it
  const prevLatestId = state.activeRun?.id;
  if (autoFocusLatest && payload.latestRunId && payload.latestRunId !== prevLatestId) {
    const newest = payload.runs?.find((r) => r.id === payload.latestRunId);
    if (newest && newest.status === 'running') {
      state.isNewDraft = false;
      state.selectedRunId = newest.id;
    }
  }

  if (!state.isNewDraft) {
    if (payload.activeRun) {
      state.activeRun = payload.activeRun;
      state.selectedRunId = payload.activeRun.id;
    } else if (!state.selectedRunId && payload.latestRunId) {
      state.selectedRunId = payload.latestRunId;
    }
  }

  renderAll();
}

// Register handlers BEFORE connect() so no initial notification is missed!
app.ontoolinput = () => {
  els.liveStatusText.textContent = '加载中...';
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    state.isNewDraft = false;
    if (result.structuredContent.activeRun?.id) {
      state.selectedRunId = result.structuredContent.activeRun.id;
    }
    applyPayload(result.structuredContent, { autoFocusLatest: true });
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function updateLiveClock() {
  const run = state.activeRun;
  if (!run || state.isNewDraft) {
    els.liveStatusPill.className = 'status-pill';
    els.liveStatusText.textContent = '空闲';
    return;
  }
  const dur = run.status === 'running' ? Date.now() - run.startedAt : run.durationMs;
  els.liveStatusPill.className = `status-pill ${run.status}`;
  let statusStr = '';
  if (run.status === 'running') {
    statusStr = `${run.liveStatus || '执行中'} · ${formatDuration(dur)}`;
  } else if (run.status === 'completed') {
    statusStr = `已完成 · ${formatDuration(dur)}`;
  } else if (run.status === 'stopped') {
    statusStr = `已停止 · ${formatDuration(dur)}`;
  } else {
    statusStr = `失败 · ${formatDuration(dur)}`;
  }
  els.liveStatusText.textContent = statusStr;
  els.liveStatusPill.title = statusStr;
}

const MODE_SVGS = {
  auto: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="9 1.5 3.5 9 8 9 7 14.5 12.5 7 8 7 9 1.5"/></svg>',
  acceptEdits: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5l2 2L5.5 12.5H3.5v-2z"/></svg>',
  plan: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="2.5" width="10" height="11" rx="1.5"/><line x1="5.5" y1="6" x2="10.5" y2="6"/><line x1="5.5" y1="9" x2="10.5" y2="9"/></svg>',
  manual: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4l5-2z"/></svg>',
  dontAsk: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2"/></svg>',
  bypassPermissions: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="3.5 4.5 7.5 8 3.5 11.5"/><polyline points="8.5 4.5 12.5 8 8.5 11.5"/></svg>',
};

function syncSendBtnState() {
  const sendBtn = document.getElementById('btnSend');
  if (sendBtn) {
    sendBtn.classList.toggle('ready', els.promptInput.value.trim().length > 0);
  }
}

function renderControls() {
  const cfg = state.config;
  els.selectedModelText.textContent = cfg.model || '选择模型';
  els.selectedEffortText.textContent = effortLabel(cfg.effort);
  const m = modeInfo(cfg.permissionMode);
  els.selectedModeIcon.innerHTML = MODE_SVGS[m.id] || MODE_SVGS.auto;
  els.selectedModeText.textContent = m.label;
  if (document.activeElement !== els.cwdInput) {
    els.cwdInput.value = cfg.defaultCwd || '';
  }
  els.runCount.textContent = String(state.runs.length);

  // Model Popover list
  els.modelList.innerHTML = '';
  for (const item of state.availableModels) {
    const div = document.createElement('div');
    div.className = 'popover-item' + (item.model === cfg.model ? ' selected' : '');
    div.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div class="popover-item-title">${escapeHtml(item.model)}</div>
        <div class="popover-item-desc">${escapeHtml(item.label)}${item.description ? ' · ' + escapeHtml(item.description) : ''}</div>
      </div>
      ${item.model === cfg.model ? '<span class="check-mark">✓</span>' : ''}
    `;
    div.addEventListener('click', async () => {
      await updateConfig({ model: item.model });
      closePopovers();
      showToast(`已切换模型: ${item.model}`);
    });
    els.modelList.appendChild(div);
  }

  // Effort 5-dot bar
  els.effortLabelText.textContent = `(${effortLabel(cfg.effort)})`;
  els.effortDots.innerHTML = '';
  for (const eff of EFFORTS) {
    const btn = document.createElement('button');
    btn.className = 'effort-dot' + (eff.id === cfg.effort ? ' active' : '');
    btn.title = `${eff.label} (${eff.id})`;
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await updateConfig({ effort: eff.id });
      showToast(`思考强度: ${eff.label} (${eff.id})`);
    });
    els.effortDots.appendChild(btn);
  }

  // Permission Mode list
  els.modeList.innerHTML = '';
  for (const mode of MODES) {
    const div = document.createElement('div');
    div.className = 'popover-item' + (mode.id === cfg.permissionMode ? ' selected' : '');
    div.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div class="popover-item-title">${mode.icon} ${escapeHtml(mode.label)}</div>
        <div class="popover-item-desc">${escapeHtml(mode.desc)}</div>
      </div>
      ${mode.id === cfg.permissionMode ? '<span class="check-mark">✓</span>' : ''}
    `;
    div.addEventListener('click', async () => {
      await updateConfig({ permissionMode: mode.id });
      closePopovers();
      showToast(`权限模式: ${mode.label}`);
    });
    els.modeList.appendChild(div);
  }

  // Resume toggle & Send/Stop button
  const run = !state.isNewDraft ? state.activeRun : null;
  if (run && run.sessionId && run.status !== 'running') {
    els.resumeWrap.style.display = 'inline-flex';
    els.resumeLabel.textContent = `续聊当前会话 (${run.sessionId.slice(0, 8)})`;
  } else {
    els.resumeWrap.style.display = 'none';
  }

  if (run && run.status === 'running') {
    els.actionBtnWrap.innerHTML = `<button id="btnStop" class="stop-btn" title="停止正在运行的 Claude Code" aria-label="停止"><svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><rect x="3" y="3" width="10" height="10" rx="2"/></svg></button>`;
    document.getElementById('btnStop').addEventListener('click', async () => {
      const payload = await callServer('app_stop_run', { runId: run.id });
      applyPayload(payload);
      showToast('已停止任务');
    });
  } else {
    els.actionBtnWrap.innerHTML = `<button id="btnSend" class="send-btn" title="发送" aria-label="发送"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="12.5" x2="8" y2="3.5"/><polyline points="4.2 7.2 8 3.4 11.8 7.2"/></svg></button>`;
    document.getElementById('btnSend').addEventListener('click', submitPrompt);
    syncSendBtnState();
  }
}

function renderHistoryDrawer() {
  els.historyDrawer.classList.toggle('open', state.historyOpen);
  els.btnHistory.classList.toggle('active', state.historyOpen);
  if (!state.historyOpen) return;

  if (state.runs.length === 0) {
    els.historyDrawer.innerHTML = `<div style="padding:14px;text-align:center;color:var(--text-tertiary);font-size:12px;">暂无任务记录</div>`;
    return;
  }

  els.historyDrawer.innerHTML = '';
  for (const r of state.runs) {
    const item = document.createElement('div');
    const isSel = !state.isNewDraft && state.activeRun?.id === r.id;
    item.className = 'history-item' + (isSel ? ' selected' : '');
    const statusDotColor =
      r.status === 'running'
        ? 'var(--accent)'
        : r.status === 'completed'
        ? 'var(--success)'
        : r.status === 'stopped'
        ? 'var(--warning)'
        : 'var(--danger)';

    item.innerHTML = `
      <div class="history-meta">
        <div class="history-title">
          <span style="width:7px;height:7px;border-radius:50%;background:${statusDotColor};flex-shrink:0;"></span>
          <span class="source-tag ${r.source === 'antigravity' ? 'antigravity' : 'user'}">${r.source === 'antigravity' ? 'Antigravity' : '手动'}</span>
          <span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(r.title)}</span>
        </div>
        <div class="history-sub">
          <span>${escapeHtml(r.model)}</span>
          <span>${r.numTurns || 0} 轮</span>
          <span>${formatDuration(r.durationMs)}</span>
          <span>${formatTime(r.createdAt)}</span>
        </div>
      </div>
      <button class="icon-del" title="删除记录">×</button>
    `;

    item.addEventListener('click', async (e) => {
      if (e.target.closest('.icon-del')) return;
      state.isNewDraft = false;
      state.selectedRunId = r.id;
      state.historyOpen = false;
      state.promptExpanded = false;
      const payload = await callServer('app_get_state', { selectedRunId: r.id });
      applyPayload(payload);
    });

    item.querySelector('.icon-del').addEventListener('click', async (e) => {
      e.stopPropagation();
      const payload = await callServer('app_delete_run', { runId: r.id });
      if (state.selectedRunId === r.id) state.selectedRunId = null;
      applyPayload(payload);
    });

    els.historyDrawer.appendChild(item);
  }
}

function renderRunStrip() {
  const run = !state.isNewDraft ? state.activeRun : null;
  if (!run) {
    els.runStrip.style.display = 'none';
    return;
  }
  els.runStrip.style.display = 'flex';
  const isAgy = run.source === 'antigravity';
  els.runSourceTag.className = `source-tag ${isAgy ? 'antigravity' : 'user'}`;
  els.runSourceTag.textContent = isAgy ? 'Antigravity 派发' : '手动发送';
  els.runTurnsChip.textContent = `${run.numTurns || 0} 轮`;

  const files = run.modifiedFiles || [];
  const filesSig = files.join('|');
  if (els.runFilesRow.dataset.sig !== filesSig) {
    els.runFilesRow.dataset.sig = filesSig;
    if (files.length) {
      els.runFilesRow.style.display = 'flex';
      els.runFilesRow.innerHTML = `
        <span style="color:var(--text-tertiary);">改动文件:</span>
        ${files
          .map(
            (fp) =>
              `<span class="chip clickable file-chip" data-open-file="${escapeHtml(fp)}" title="${escapeHtml(fp)}">📄 ${escapeHtml(baseName(fp))}</span>`
          )
          .join('')}
      `;
      els.runFilesRow.querySelectorAll('[data-open-file]').forEach((chip) => {
        chip.addEventListener('click', () => openWorkspaceFile(chip.getAttribute('data-open-file')));
      });
    } else {
      els.runFilesRow.style.display = 'none';
      els.runFilesRow.innerHTML = '';
    }
  }
}

let renderedRunId = null;
const timelineNodes = new Map();

function renderTimeline() {
  const run = !state.isNewDraft ? state.activeRun : null;
  if (!run) {
    if (renderedRunId !== '__empty__') {
      renderedRunId = '__empty__';
      timelineNodes.clear();
      els.timeline.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon"><svg viewBox="0 0 24 24" width="24" height="24" xmlns="http://www.w3.org/2000/svg"><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" fill="#D97757" fill-rule="nonzero"/></svg></div>
          <h3>agy-claude 实时协作面板</h3>
          <p>在下方切换模型、思考强度与权限模式后，Antigravity 派发任务时会自动沿用这些设置，并在这里实时展示 Claude 的思考与每一步工具调用。</p>
        </div>
      `;
    }
    return;
  }

  const wasAtBottom = state.stickToBottom;
  const switchedRun = renderedRunId !== run.id;
  if (switchedRun) {
    renderedRunId = run.id;
    timelineNodes.clear();
    els.timeline.innerHTML = '';
  }

  const seenKeys = new Set();

  // 1. Prompt Card (in-place)
  const promptKey = 'prompt';
  seenKeys.add(promptKey);
  const isLong = (run.prompt || '').length > 260;
  let promptCard = timelineNodes.get(promptKey);
  if (!promptCard) {
    promptCard = document.createElement('div');
    promptCard.className = 'prompt-card' + (run.source === 'antigravity' ? ' antigravity' : '');
    promptCard.innerHTML = `
      <div class="prompt-head">
        <span>${run.source === 'antigravity' ? '🤖 Antigravity 派发任务单' : '👤 你的指令'}${run.resumeFrom ? ` · 续聊 ${escapeHtml(run.resumeFrom.slice(0, 8))}` : ''}</span>
        <span>${formatTime(run.createdAt)}</span>
      </div>
      <div class="prompt-body ${state.promptExpanded || !isLong ? 'expanded' : ''}">${escapeHtml(run.prompt)}</div>
      ${isLong ? `<button class="link-btn" data-toggle-prompt="1">${state.promptExpanded ? '收起任务单' : '展开完整任务单'}</button>` : ''}
    `;
    const toggleBtn = promptCard.querySelector('[data-toggle-prompt]');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        state.promptExpanded = !state.promptExpanded;
        renderTimeline();
      });
    }
    timelineNodes.set(promptKey, promptCard);
    els.timeline.appendChild(promptCard);
  } else {
    const bodyEl = promptCard.querySelector('.prompt-body');
    if (bodyEl) bodyEl.classList.toggle('expanded', state.promptExpanded || !isLong);
    const toggleBtn = promptCard.querySelector('[data-toggle-prompt]');
    if (toggleBtn) toggleBtn.textContent = state.promptExpanded ? '收起任务单' : '展开完整任务单';
  }

  // Pair tool_result events by toolUseId
  const resultsByToolId = new Map();
  for (const ev of run.events || []) {
    if (ev.kind === 'tool_result' && ev.toolUseId) {
      resultsByToolId.set(ev.toolUseId, ev);
    }
  }

  // 2. Event Stream (in-place keyed updates — never resets internal scrollTop!)
  for (const ev of run.events || []) {
    if (ev.kind === 'tool_result') continue;

    if (ev.kind === 'system') {
      const nodeKey = `system:${ev.seq}`;
      seenKeys.add(nodeKey);
      let div = timelineNodes.get(nodeKey);
      if (!div) {
        div = document.createElement('div');
        div.className = 'ev-system';
        div.textContent = `${formatTime(ev.ts)} · ${ev.text}`;
        timelineNodes.set(nodeKey, div);
        els.timeline.appendChild(div);
      }
      continue;
    }

    if (ev.kind === 'thinking') {
      const stateKey = `${run.id}:${ev.seq}`;
      const nodeKey = `thinking:${ev.seq}`;
      seenKeys.add(nodeKey);
      const isOpen = state.expandedThinking.has(stateKey);
      const text = ev.text || '';
      const label = ev.done ? `💭 思考过程 · ${text.length} 字` : `💭 正在思考... · ${text.length} 字`;

      let card = timelineNodes.get(nodeKey);
      if (!card) {
        card = document.createElement('div');
        card.className = 'ev-thinking' + (isOpen ? ' open' : '');
        card.innerHTML = `
          <div class="ev-thinking-head">
            <span class="ev-thinking-label"></span>
            <span class="ev-thinking-arrow"></span>
          </div>
          <div class="ev-thinking-body"></div>
        `;
        card.querySelector('.ev-thinking-head').addEventListener('click', () => {
          if (state.expandedThinking.has(stateKey)) state.expandedThinking.delete(stateKey);
          else state.expandedThinking.add(stateKey);
          renderTimeline();
        });
        timelineNodes.set(nodeKey, card);
        els.timeline.appendChild(card);
      }

      card.classList.toggle('open', isOpen);
      const labelEl = card.querySelector('.ev-thinking-label');
      const arrowEl = card.querySelector('.ev-thinking-arrow');
      const bodyEl = card.querySelector('.ev-thinking-body');
      if (labelEl.textContent !== label) labelEl.textContent = label;
      arrowEl.textContent = isOpen ? '▾' : '▸';

      if (bodyEl.dataset.textLen !== String(text.length) || bodyEl.textContent !== text) {
        const savedTop = bodyEl.scrollTop;
        bodyEl.textContent = text;
        bodyEl.dataset.textLen = String(text.length);
        // Preserve user's exact scroll position when reading expanded thinking block
        bodyEl.scrollTop = savedTop;
      }
      continue;
    }

    if (ev.kind === 'tool_use') {
      const stateKey = `${run.id}:${ev.seq}`;
      const nodeKey = `tool:${ev.seq}`;
      seenKeys.add(nodeKey);
      const isOpen = state.expandedTools.has(stateKey);
      const resultEv = ev.toolUseId ? resultsByToolId.get(ev.toolUseId) : null;
      const icon = TOOL_ICONS[ev.name] || '🔧';

      const statusMark = !ev.done
        ? '⏳'
        : resultEv
        ? resultEv.isError
          ? '❌'
          : '✓'
        : run.status === 'running'
        ? '⏳'
        : '✓';

      const inputStr = ev.input ? JSON.stringify(ev.input, null, 2) : ev.inputJson || '';
      const resultStr = resultEv ? resultEv.output || '(无输出)' : '';
      const bodySig = `${inputStr.length}:${resultStr.length}:${resultEv ? (resultEv.isError ? 'E' : 'O') : 'N'}`;

      let card = timelineNodes.get(nodeKey);
      if (!card) {
        card = document.createElement('div');
        card.className = 'ev-tool';
        card.innerHTML = `
          <div class="ev-tool-head">
            <div class="ev-tool-left">
              <span class="tool-badge"></span>
              <span class="tool-summary"></span>
            </div>
            <div class="ev-tool-right">
              <button class="open-file-btn" style="display:none;" title="在 Antigravity 中打开文件">打开</button>
              <span class="tool-status" style="font-size:11px;"></span>
              <span class="tool-arrow" style="font-size:11px;color:var(--text-tertiary);"></span>
            </div>
          </div>
          <div class="ev-tool-body"></div>
        `;
        card.querySelector('.open-file-btn').addEventListener('click', (e) => {
          e.stopPropagation();
          const fp = card.dataset.filePath;
          if (fp) openWorkspaceFile(fp);
        });
        card.querySelector('.ev-tool-head').addEventListener('click', () => {
          if (state.expandedTools.has(stateKey)) state.expandedTools.delete(stateKey);
          else state.expandedTools.add(stateKey);
          renderTimeline();
        });
        timelineNodes.set(nodeKey, card);
        els.timeline.appendChild(card);
      }

      card.classList.toggle('open', isOpen);
      card.classList.toggle('error', Boolean(resultEv?.isError));
      card.dataset.filePath = ev.filePath || '';

      const badgeEl = card.querySelector('.tool-badge');
      const sumEl = card.querySelector('.tool-summary');
      const openBtn = card.querySelector('.open-file-btn');
      const statusEl = card.querySelector('.tool-status');
      const arrowEl = card.querySelector('.tool-arrow');
      const bodyEl = card.querySelector('.ev-tool-body');

      badgeEl.textContent = `${icon} ${ev.name}`;
      sumEl.textContent = ev.summary || '';
      sumEl.title = ev.summary || '';
      openBtn.style.display = ev.filePath ? 'inline-block' : 'none';
      statusEl.textContent = statusMark;
      statusEl.style.color = resultEv?.isError ? 'var(--danger)' : 'var(--text-tertiary)';
      arrowEl.textContent = isOpen ? '▾' : '▸';

      if (bodyEl.dataset.sig !== bodySig) {
        const prevScrolls = Array.from(bodyEl.querySelectorAll('.code-box')).map((b) => b.scrollTop);
        bodyEl.innerHTML = `
          ${inputStr ? `<div class="code-label">参数</div><pre class="code-box">${escapeHtml(inputStr)}</pre>` : ''}
          ${resultEv ? `<div class="code-label">${resultEv.isError ? '错误输出' : '返回结果'}</div><pre class="code-box">${escapeHtml(resultStr)}</pre>` : ''}
        `;
        bodyEl.dataset.sig = bodySig;
        Array.from(bodyEl.querySelectorAll('.code-box')).forEach((b, i) => {
          if (prevScrolls[i]) b.scrollTop = prevScrolls[i];
        });
      }
      continue;
    }

    if (ev.kind === 'text') {
      const nodeKey = `text:${ev.seq}`;
      seenKeys.add(nodeKey);
      const text = ev.text || '';
      let div = timelineNodes.get(nodeKey);
      if (!div) {
        div = document.createElement('div');
        div.className = 'ev-text';
        timelineNodes.set(nodeKey, div);
        els.timeline.appendChild(div);
      }
      if (div.dataset.textLen !== String(text.length)) {
        div.innerHTML = renderSimpleMarkdown(text);
        div.dataset.textLen = String(text.length);
      }
      continue;
    }

    if (ev.kind === 'stderr') {
      const nodeKey = `stderr:${ev.seq}`;
      seenKeys.add(nodeKey);
      let div = timelineNodes.get(nodeKey);
      if (!div) {
        div = document.createElement('div');
        div.className = 'ev-stderr';
        div.textContent = ev.text || '';
        timelineNodes.set(nodeKey, div);
        els.timeline.appendChild(div);
      }
      continue;
    }

    if (ev.kind === 'result') {
      const nodeKey = `result:${ev.seq}`;
      seenKeys.add(nodeKey);
      let div = timelineNodes.get(nodeKey);
      if (!div) {
        div = document.createElement('div');
        div.className = 'ev-result' + (ev.isError ? ' error' : '');
        div.innerHTML = `
          <span>${ev.isError ? '❌ ' : '✅ '}${escapeHtml(ev.text || (ev.isError ? '执行失败' : '已完成'))}</span>
          <span>${ev.numTurns || 0} 轮 · ${formatDuration(ev.durationMs)}</span>
        `;
        timelineNodes.set(nodeKey, div);
        els.timeline.appendChild(div);
      }
    }
  }

  // Remove any stale nodes no longer in current run events
  for (const [k, node] of timelineNodes) {
    if (!seenKeys.has(k)) {
      node.remove();
      timelineNodes.delete(k);
    }
  }

  if (wasAtBottom && switchedRun) {
    els.timeline.scrollTop = els.timeline.scrollHeight;
  } else if (wasAtBottom && !els.timeline.querySelector('.ev-thinking.open:hover, .ev-tool.open:hover')) {
    els.timeline.scrollTop = els.timeline.scrollHeight;
  }
}

function renderAll() {
  updateLiveClock();
  renderControls();
  renderHistoryDrawer();
  renderRunStrip();
  renderTimeline();
}

// ---------------------------------------------------------------------------
// Actions & Polling
// ---------------------------------------------------------------------------

async function updateConfig(patch) {
  const res = await callServer('app_save_config', patch);
  if (res?.config) state.config = res.config;
  if (typeof res?.revision === 'number') state.revision = res.revision;
  renderControls();
}

function closePopovers() {
  state.openPopover = null;
  els.modelPopover.classList.remove('open');
  els.modePopover.classList.remove('open');
  els.extraPopover.classList.remove('open');
  els.slashPopover.classList.remove('open');
  els.btnExtra.classList.remove('active');
  els.btnSlash.classList.remove('active');
}

function togglePopover(which) {
  if (state.openPopover === which) {
    closePopovers();
    return;
  }
  state.openPopover = which;
  els.modelPopover.classList.toggle('open', which === 'model');
  els.modePopover.classList.toggle('open', which === 'mode');
  els.extraPopover.classList.toggle('open', which === 'extra');
  els.slashPopover.classList.toggle('open', which === 'slash');
  els.btnExtra.classList.toggle('active', which === 'extra');
  els.btnSlash.classList.toggle('active', which === 'slash');
}

async function submitPrompt() {
  const text = els.promptInput.value.trim();
  if (!text) return;
  const run = !state.isNewDraft ? state.activeRun : null;
  const resumeSessionId =
    run && run.sessionId && run.status !== 'running' && els.chkResume.checked ? run.sessionId : undefined;

  els.promptInput.value = '';
  els.promptInput.style.height = '';
  syncSendBtnState();
  state.isNewDraft = false;
  state.stickToBottom = true;
  state.promptExpanded = false;

  try {
    const payload = await callServer('app_start_run', {
      prompt: text,
      cwd: state.config.defaultCwd,
      resumeSessionId,
    });
    if (payload?.activeRun?.id) {
      state.selectedRunId = payload.activeRun.id;
    }
    applyPayload(payload);
    schedulePoll(400);
  } catch (err) {
    showToast('发送失败: ' + (err?.message || err));
  }
}

async function pollOnce() {
  if (state.pollInFlight) return;
  state.pollInFlight = true;
  try {
    const payload = await callServer('app_get_state', {
      selectedRunId: state.isNewDraft ? undefined : state.selectedRunId || undefined,
      knownRevision: state.revision,
    });
    applyPayload(payload, { autoFocusLatest: true });
  } catch {
    // ignore transient poll error
  } finally {
    state.pollInFlight = false;
    const anyRunning = state.runs.some((r) => r.status === 'running') || state.activeRun?.status === 'running';
    schedulePoll(anyRunning ? 650 : 2200);
  }
}

function schedulePoll(ms) {
  clearTimeout(state.pollTimer);
  state.pollTimer = setTimeout(pollOnce, ms);
}

// UI event bindings
els.btnHistory.addEventListener('click', (e) => {
  e.stopPropagation();
  closePopovers();
  state.historyOpen = !state.historyOpen;
  renderHistoryDrawer();
});

els.btnNew.addEventListener('click', () => {
  closePopovers();
  state.historyOpen = false;
  state.isNewDraft = true;
  state.activeRun = null;
  state.selectedRunId = null;
  renderAll();
  els.promptInput.focus();
});

els.btnModelPicker.addEventListener('click', (e) => {
  e.stopPropagation();
  state.historyOpen = false;
  renderHistoryDrawer();
  togglePopover('model');
});

els.btnModePicker.addEventListener('click', (e) => {
  e.stopPropagation();
  state.historyOpen = false;
  renderHistoryDrawer();
  togglePopover('mode');
});

els.btnReloadModels.addEventListener('click', async (e) => {
  e.stopPropagation();
  const payload = await callServer('app_reload_models', {});
  applyPayload(payload);
  showToast('已重新读取本地模型列表');
});

els.btnExtra.addEventListener('click', (e) => {
  e.stopPropagation();
  state.historyOpen = false;
  renderHistoryDrawer();
  togglePopover('extra');
  if (state.openPopover === 'extra') {
    els.cwdInput.value = state.config.defaultCwd || '';
  }
});

els.btnSlash.addEventListener('click', (e) => {
  e.stopPropagation();
  state.historyOpen = false;
  renderHistoryDrawer();
  togglePopover('slash');
});

els.slashList.addEventListener('click', (e) => {
  const item = e.target.closest('.popover-item');
  if (!item) return;
  const action = item.getAttribute('data-quick-action');
  const cmd = item.getAttribute('data-quick-cmd');
  closePopovers();
  if (action === 'new') {
    els.btnNew.click();
    return;
  }
  if (cmd) {
    els.promptInput.value = cmd;
    els.promptInput.dispatchEvent(new Event('input'));
    els.promptInput.focus();
  }
});

els.cwdInput.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') {
    const val = els.cwdInput.value.trim();
    if (val) {
      await updateConfig({ defaultCwd: val });
      showToast('已更新默认工作目录');
    }
    closePopovers();
  } else if (e.key === 'Escape') {
    closePopovers();
  }
});

els.promptInput.addEventListener('input', () => {
  els.promptInput.style.height = 'auto';
  els.promptInput.style.height = Math.min(120, Math.max(40, els.promptInput.scrollHeight)) + 'px';
  syncSendBtnState();
});

els.promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (state.activeRun?.status === 'running' && !state.isNewDraft) return;
    submitPrompt();
  }
});

document.addEventListener('click', (e) => {
  if (
    !e.target.closest('.popover') &&
    !e.target.closest('.picker-trigger') &&
    !e.target.closest('.mode-trigger') &&
    !e.target.closest('.toolbar-icon-btn')
  ) {
    closePopovers();
  }
  if (state.historyOpen && !e.target.closest('.history-drawer') && !e.target.closest('#btnHistory')) {
    state.historyOpen = false;
    renderHistoryDrawer();
  }
});

// ---------------------------------------------------------------------------
// Connect & Bootstrap
// ---------------------------------------------------------------------------

async function boot() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  try {
    const initial = await callServer('app_get_state', {});
    applyPayload(initial, { autoFocusLatest: true });
  } catch (err) {
    els.liveStatusText.textContent = '初始化失败';
    showToast(err?.message || '连接 MCP Server 失败');
  }

  schedulePoll(1000);
  setInterval(updateLiveClock, 1000);
}

boot().catch((err) => {
  els.liveStatusText.textContent = '连接异常';
  console.error(err);
});
