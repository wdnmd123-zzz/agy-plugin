export function createPanelHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>额度自动续聊</title>
<script src="/preload.js"></script>
<style>
  :root {
    color-scheme: light dark;
    --bg: var(--background, #f6f7f9);
    --card-bg: var(--card, #ffffff);
    --fg: var(--foreground, #1a1d21);
    --fg-muted: var(--muted-foreground, #616a73);
    --border-col: var(--border, rgba(0, 0, 0, 0.09));
    --accent: var(--primary, #2563eb);
    --accent-fg: var(--primary-foreground, #ffffff);
    --surface: color-mix(in srgb, var(--fg) 5%, transparent);
    --surface-hover: color-mix(in srgb, var(--fg) 9%, transparent);
    --ok: #2ea043;
    --warn: #d29922;
    --bad: #d93025;
    --font: var(--font-family, "Google Sans", system-ui, -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif);
    --mono: var(--editor-font-family, ui-monospace, SFMono-Regular, Consolas, monospace);
  }
  :root[data-theme="dark"] {
    color-scheme: dark;
    --bg: var(--background, #141518);
    --card-bg: var(--card, #1d1f24);
    --fg: var(--foreground, #e8eaed);
    --fg-muted: var(--muted-foreground, #9aa0a6);
    --border-col: var(--border, rgba(255, 255, 255, 0.1));
    --accent: var(--primary, #4da3ff);
    --accent-fg: var(--primary-foreground, #0b1220);
    --ok: #3fb950;
    --warn: #e3b341;
    --bad: #f28b82;
    --surface: color-mix(in srgb, var(--fg) 7%, transparent);
    --surface-hover: color-mix(in srgb, var(--fg) 12%, transparent);
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--font);
    font-size: 13px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }
  .wrap {
    max-width: 560px;
    margin: 0 auto;
    padding: 14px 14px 28px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .title-box { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .title { font-size: 15px; font-weight: 600; margin: 0; white-space: nowrap; }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    background: var(--surface);
    color: var(--fg-muted);
    white-space: nowrap;
  }
  .pill.on { background: color-mix(in srgb, var(--ok) 15%, transparent); color: var(--ok); }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .card {
    background: var(--card-bg);
    border: 1px solid var(--border-col);
    border-radius: 10px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .card-title { font-size: 12px; font-weight: 600; color: var(--fg-muted); letter-spacing: 0.02em; }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .row-label { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .row-label strong { font-size: 13px; font-weight: 500; }
  .row-label span { font-size: 11px; color: var(--fg-muted); }
  .switch { position: relative; display: inline-block; width: 36px; height: 20px; flex: none; }
  .switch input { opacity: 0; width: 0; height: 0; }
  .slider {
    position: absolute; cursor: pointer; inset: 0; border-radius: 999px;
    background: color-mix(in srgb, var(--fg) 22%, transparent);
    transition: background-color 0.16s ease;
  }
  .slider::before {
    content: ""; position: absolute; width: 14px; height: 14px; left: 3px; top: 3px;
    border-radius: 50%; background: #fff; transition: transform 0.16s ease;
  }
  .switch input:checked + .slider { background: var(--ok); }
  .switch input:checked + .slider::before { transform: translateX(16px); }
  .btn {
    border: 1px solid var(--border-col);
    background: var(--surface);
    color: var(--fg);
    border-radius: 7px;
    padding: 4px 9px;
    font-size: 12px;
    cursor: pointer;
    font-family: inherit;
    white-space: nowrap;
  }
  .btn:hover { background: var(--surface-hover); }
  .btn.primary {
    background: var(--accent);
    color: var(--accent-fg);
    border-color: transparent;
  }
  .btn.danger { color: var(--bad); }
  .btn-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .err {
    padding: 8px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--bad) 12%, transparent);
    color: var(--bad);
    font-size: 12px;
  }
  .toast {
    position: fixed; right: 14px; bottom: 14px; padding: 6px 12px;
    border-radius: 8px; background: var(--fg); color: var(--bg);
    font-size: 12px; opacity: 0; pointer-events: none; transition: opacity 0.16s ease;
  }
  .toast.show { opacity: 0.94; }
  .pool { display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 8px; background: var(--surface); }
  .pool-name { font-size: 12px; font-weight: 600; }
  .bucket { display: grid; grid-template-columns: 52px 1fr 44px; align-items: center; gap: 8px; font-size: 11px; }
  .bar { height: 6px; border-radius: 999px; background: color-mix(in srgb, var(--fg) 12%, transparent); overflow: hidden; }
  .bar-fill { height: 100%; background: var(--ok); transition: width 0.2s ease; }
  .bar-fill.low { background: var(--warn); }
  .bar-fill.empty { background: var(--bad); }
  .sub { font-size: 11px; color: var(--fg-muted); }
  .mono { font-family: var(--mono); }
  .empty-state { font-size: 12px; color: var(--fg-muted); text-align: center; padding: 10px 4px; }
  .q-item {
    border: 1px solid var(--border-col);
    border-radius: 8px;
    padding: 9px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: var(--surface);
  }
  .q-title { font-size: 13px; font-weight: 500; word-break: break-word; }
  .q-meta { display: flex; flex-wrap: wrap; gap: 6px; font-size: 11px; color: var(--fg-muted); }
  .tag {
    display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 5px;
    background: color-mix(in srgb, var(--fg) 9%, transparent); font-size: 11px;
  }
  .tag.resuming { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); }
  .tag.warn { background: color-mix(in srgb, var(--warn) 18%, transparent); color: var(--warn); }
  .q-err { font-size: 11px; color: var(--fg-muted); word-break: break-word; }
  details summary { cursor: pointer; font-size: 12px; font-weight: 600; color: var(--fg-muted); }
  .form-grid { display: grid; grid-template-columns: 1fr 78px; gap: 8px; align-items: center; margin-top: 8px; }
  input[type="number"], textarea {
    width: 100%; border: 1px solid var(--border-col); border-radius: 6px;
    background: var(--bg); color: var(--fg); font-family: inherit; font-size: 12px; padding: 5px 8px;
  }
  textarea { min-height: 60px; resize: vertical; margin-top: 6px; }
  .hist-item {
    display: flex; justify-content: space-between; gap: 8px; font-size: 11px;
    padding: 5px 0; border-bottom: 1px solid var(--border-col);
  }
  .hist-item:last-child { border-bottom: none; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div class="title-box">
      <h1 class="title">额度自动续聊</h1>
      <span id="status-pill" class="pill"><span class="dot"></span><span id="status-text">加载中</span></span>
    </div>
    <button id="btn-refresh" type="button" class="btn">刷新</button>
  </div>

  <div id="err-box" class="err" hidden></div>

  <div class="card">
    <div class="row">
      <div class="row-label">
        <strong>自动恢复开关</strong>
        <span>检测到额度恢复后，自动向暂停对话发送续聊指令</span>
      </div>
      <label class="switch">
        <input id="toggle-enabled" type="checkbox" />
        <span class="slider"></span>
      </label>
    </div>
    <div class="row">
      <div class="row-label">
        <strong>本地异常兜底扫描</strong>
        <span>当 Hook 未捕获时，自动扫描近期空闲对话的额度报错</span>
      </div>
      <label class="switch">
        <input id="toggle-db" type="checkbox" />
        <span class="slider"></span>
      </label>
    </div>
  </div>

  <div class="card">
    <div class="card-head">
      <span class="card-title">实时配额池</span>
      <button id="btn-quota-refresh" type="button" class="btn">刷新配额</button>
    </div>
    <div id="quota-list" class="empty-state">暂无配额数据</div>
    <div id="quota-meta" class="sub"></div>
  </div>

  <div class="card">
    <div class="card-head">
      <span class="card-title">等待队列 (<span id="q-count">0</span>)</span>
      <button id="btn-add-cur" type="button" class="btn">加入当前对话</button>
    </div>
    <div id="queue-list" class="empty-state">当前没有等待额度恢复的对话</div>
  </div>

  <div class="card">
    <details>
      <summary>高级设置</summary>
      <div style="margin-top:8px;">
        <label class="sub" for="in-prompt">续聊提示词</label>
        <textarea id="in-prompt" maxlength="500"></textarea>
      </div>
      <div class="form-grid">
        <label class="sub" for="in-buffer">重置后缓冲秒数</label>
        <input id="in-buffer" type="number" min="0" max="600" />
        <label class="sub" for="in-stagger">多对话间隔秒数</label>
        <input id="in-stagger" type="number" min="0" max="120" />
        <label class="sub" for="in-retries">最大重试次数</label>
        <input id="in-retries" type="number" min="1" max="20" />
        <label class="sub" for="in-cooldown">限流冷却秒数</label>
        <input id="in-cooldown" type="number" min="30" max="3600" />
      </div>
      <div class="btn-group" style="justify-content:space-between;margin-top:10px;">
        <button id="btn-reset" type="button" class="btn">恢复默认</button>
        <button id="btn-save-settings" type="button" class="btn primary">保存设置</button>
      </div>
    </details>
  </div>

  <div class="card">
    <div class="card-head">
      <span class="card-title">最近记录</span>
      <button id="btn-clear-hist" type="button" class="btn">清空</button>
    </div>
    <div id="history-list" class="empty-state">暂无记录</div>
  </div>
</div>
<div id="toast" class="toast">已保存</div>

<script>
(() => {
  const $ = (id) => document.getElementById(id);
  let promptDirty = false;
  let toastTimer = null;
  let currentSettings = null;
  let saving = false;
  let pendingPatch = null;
  let pendingToast = '已保存';
  let mutationVersion = 0;

  function detectHostDark() {
    const rootStyle = getComputedStyle(document.documentElement);
    const hostBg = rootStyle.getPropertyValue('--background').trim() || rootStyle.getPropertyValue('--color-background-primary').trim();
    if (hostBg) {
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;color:' + hostBg;
      document.documentElement.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      const nums = (c.match(/[\\d.]+/g) || []).map(Number);
      if (c.startsWith('oklch(') || c.startsWith('oklab(')) {
        if (nums.length >= 1) return nums[0] < 0.55;
      } else if (nums.length >= 3) {
        const scale = c.startsWith('color(') ? 1 : 255;
        const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45;
      }
    }
    return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  }

  function syncTheme() {
    document.documentElement.setAttribute('data-theme', detectHostDark() ? 'dark' : 'light');
  }

  function esc(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[ch]));
  }

  function showToast(msg = '已保存') {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1400);
  }

  function showError(msg) {
    const box = $('err-box');
    box.hidden = !msg;
    box.textContent = msg || '';
  }

  function currentConvId() {
    const params = new URLSearchParams(window.location.search);
    return window.sidecar?.conversationId || params.get('conversationId') || '';
  }

  function authHeaders() {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token') || window.sidecar?.token || '';
    const h = { 'Content-Type': 'application/json' };
    if (token) h['X-Sidecar-Token'] = token;
    return h;
  }

  async function apiGet(path) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const res = await f(path, { method: 'GET' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function apiPost(path, body = {}) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const res = await f(path, { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function formatRemain(ms, nowMs) {
    if (!ms || ms <= nowMs) return '即将检查';
    const sec = Math.max(1, Math.round((ms - nowMs) / 1000));
    if (sec < 60) return sec + '秒后';
    const min = Math.floor(sec / 60);
    if (min < 60) return min + '分钟后';
    const hr = Math.floor(min / 60);
    const rm = min % 60;
    return hr + '小时' + (rm > 0 ? rm + '分' : '') + '后';
  }

  function applySettingsUi(s = {}) {
    currentSettings = s;
    $('toggle-enabled').checked = !!s.enabled;
    $('toggle-db').checked = !!s.enableDbFallback;
    const pill = $('status-pill');
    pill.classList.toggle('on', !!s.enabled);
    $('status-text').textContent = s.enabled ? '监听中' : '已暂停';

    if (!promptDirty) $('in-prompt').value = s.resumePrompt || '';
    if (document.activeElement !== $('in-buffer')) $('in-buffer').value = s.resetBufferSeconds ?? 15;
    if (document.activeElement !== $('in-stagger')) $('in-stagger').value = s.staggerSeconds ?? 5;
    if (document.activeElement !== $('in-retries')) $('in-retries').value = s.maxRetries ?? 5;
    if (document.activeElement !== $('in-cooldown')) $('in-cooldown').value = s.rateLimitCooldownSeconds ?? 120;
  }

  function render(data, { includeSettings = true } = {}) {
    const s = data.settings || currentSettings || {};
    const nowMs = data.watcherInfo?.now || Date.now();
    if (includeSettings) {
      applySettingsUi(s);
    }

    const q = data.quota || {};
    const groups = Array.isArray(q.groups) ? q.groups : [];
    if (groups.length === 0) {
      $('quota-list').className = 'empty-state';
      $('quota-list').innerHTML = q.ok ? '当前账号暂无配额池摘要（将使用重置时间/退避策略）' : '尚未拉取配额摘要，点击“刷新配额”查看';
    } else {
      $('quota-list').className = '';
      $('quota-list').style.cssText = 'display:flex;flex-direction:column;gap:8px;';
      $('quota-list').innerHTML = groups.map((g) => {
        const rows = (g.buckets || []).map((b) => {
          const pct = Math.max(0, Math.min(100, Math.round((b.remainingFraction || 0) * 100)));
          const cls = pct < 5 ? 'empty' : pct < 20 ? 'low' : '';
          const label = b.window === '5h' ? '5小时' : b.window === 'weekly' ? '周额度' : esc(b.window);
          const resetTxt = b.resetTimeMs ? ' · ' + formatRemain(b.resetTimeMs, nowMs) + '重置' : '';
          return '<div><div class="bucket"><span>' + label + '</span><div class="bar"><div class="bar-fill ' + cls + '" style="width:' + pct + '%"></div></div><span class="mono" style="text-align:right">' + pct + '%</span></div><div class="sub" style="margin-top:2px;">' + esc(resetTxt.replace(/^ · /, '')) + '</div></div>';
        }).join('');
        return '<div class="pool"><div class="pool-name">' + esc(g.displayName) + '</div>' + rows + '</div>';
      }).join('');
    }
    const metaParts = [];
    if (q.checkedAt) metaParts.push('上次检查 ' + new Date(q.checkedAt).toLocaleTimeString('zh-CN', { hour12: false }));
    if (q.error) metaParts.push('状态：' + q.error);
    $('quota-meta').textContent = metaParts.join(' · ');

    const items = Array.isArray(data.queue) ? data.queue : [];
    $('q-count').textContent = String(items.length);
    if (items.length === 0) {
      $('queue-list').className = 'empty-state';
      $('queue-list').innerHTML = '当前没有等待额度恢复的对话';
    } else {
      $('queue-list').className = '';
      $('queue-list').style.cssText = 'display:flex;flex-direction:column;gap:8px;';
      $('queue-list').innerHTML = items.map((it) => {
        const badgeCls = it.status === 'resuming' ? 'resuming' : 'warn';
        const badgeTxt = it.status === 'resuming' ? '续聊确认中' : '等待恢复';
        const countdown = it.nextCheckAtMs ? ' · 下次检查 ' + formatRemain(it.nextCheckAtMs, nowMs) : '';
        return '<div class="q-item">' +
          '<div class="q-title">' + esc(it.title || it.conversationId.slice(0, 8)) + '</div>' +
          '<div class="q-meta">' +
            '<span class="tag ' + badgeCls + '">' + badgeTxt + '</span>' +
            '<span class="tag">' + esc(it.modelName || 'auto') + '</span>' +
            (it.matchedGroup ? '<span class="tag">' + esc(it.matchedGroup) + '</span>' : '') +
            '<span class="tag">尝试 ' + (it.attempts || 0) + '/' + (s.maxRetries ?? 5) + '</span>' +
          '</div>' +
          '<div class="sub">' + esc((it.statusReason || '') + countdown) + '</div>' +
          (it.error ? '<div class="q-err">' + esc(it.error) + '</div>' : '') +
          '<div class="btn-group">' +
            '<button type="button" class="btn primary" data-act="resume" data-cid="' + esc(it.conversationId) + '">立即续聊</button>' +
            '<button type="button" class="btn danger" data-act="remove" data-cid="' + esc(it.conversationId) + '">移除</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    const hist = Array.isArray(data.history) ? data.history.slice(0, 20) : [];
    if (hist.length === 0) {
      $('history-list').className = 'empty-state';
      $('history-list').innerHTML = '暂无记录';
    } else {
      $('history-list').className = '';
      $('history-list').style.cssText = '';
      $('history-list').innerHTML = hist.map((h) => {
        const tm = h.at ? new Date(h.at).toLocaleTimeString('zh-CN', { hour12: false }) : '';
        return '<div class="hist-item"><span style="min-width:0;word-break:break-word;"><strong>' + esc(h.title || (h.conversationId || '').slice(0, 8)) + '</strong> · ' + esc(h.detail || h.action) + '</span><span class="sub mono" style="flex:none">' + tm + '</span></div>';
      }).join('');
    }
  }

  async function refresh() {
    const ver = mutationVersion;
    try {
      const conv = currentConvId();
      const qs = conv ? '?conversationId=' + encodeURIComponent(conv) : '';
      const data = await apiGet('/api/state' + qs);
      showError('');
      const includeSettings = ver === mutationVersion && !saving && !pendingPatch;
      render(data, { includeSettings });
    } catch (e) {
      showError('读取状态失败：' + e.message);
    }
  }

  async function patchSettings(patch, msg = '已保存') {
    mutationVersion += 1;
    if (currentSettings) {
      applySettingsUi({ ...currentSettings, ...patch });
    }
    if (saving) {
      pendingPatch = { ...(pendingPatch || {}), ...patch };
      pendingToast = msg;
      return;
    }
    saving = true;
    let nextPatch = patch;
    let nextMsg = msg;
    try {
      while (nextPatch) {
        const res = await apiPost('/api/settings', nextPatch);
        showError('');
        const queued = pendingPatch;
        const queuedMsg = pendingToast;
        pendingPatch = null;
        pendingToast = '已保存';
        if (!queued) {
          if (res?.settings) applySettingsUi(res.settings);
          showToast(nextMsg);
        }
        nextPatch = queued;
        nextMsg = queuedMsg;
      }
    } catch (e) {
      showError('保存失败：' + e.message);
    } finally {
      saving = false;
      await refresh();
    }
  }

  $('toggle-enabled').addEventListener('change', (e) => patchSettings({ enabled: e.target.checked }, e.target.checked ? '已开启' : '已暂停'));
  $('toggle-db').addEventListener('change', (e) => patchSettings({ enableDbFallback: e.target.checked }));
  $('in-prompt').addEventListener('input', () => { promptDirty = true; });
  $('btn-save-settings').addEventListener('click', async () => {
    promptDirty = false;
    await patchSettings({
      resumePrompt: $('in-prompt').value,
      resetBufferSeconds: Number($('in-buffer').value),
      staggerSeconds: Number($('in-stagger').value),
      maxRetries: Number($('in-retries').value),
      rateLimitCooldownSeconds: Number($('in-cooldown').value),
    }, '设置已保存');
  });
  $('btn-reset').addEventListener('click', async () => {
    mutationVersion += 1;
    try {
      promptDirty = false;
      const res = await apiPost('/api/reset-settings', {});
      if (res?.settings) applySettingsUi(res.settings);
      showToast('已恢复默认');
      await refresh();
    } catch (e) {
      showError('重置失败：' + e.message);
    }
  });
  $('btn-refresh').addEventListener('click', refresh);
  $('btn-quota-refresh').addEventListener('click', async () => {
    try {
      await apiPost('/api/quota/refresh', {});
      showToast('已刷新配额');
      await refresh();
    } catch (e) {
      showError('刷新配额失败：' + e.message);
    }
  });
  $('btn-add-cur').addEventListener('click', async () => {
    const cid = currentConvId();
    if (!cid) { showError('未检测到当前对话 ID'); return; }
    try {
      const res = await apiPost('/api/queue/add', { conversationId: cid });
      if (!res?.ok) { showError(res?.error || '加入失败'); return; }
      showToast('已加入队列');
      await refresh();
    } catch (e) {
      showError('加入失败：' + e.message);
    }
  });
  $('btn-clear-hist').addEventListener('click', async () => {
    try {
      await apiPost('/api/history/clear', {});
      showToast('已清空记录');
      await refresh();
    } catch (e) {
      showError('清空失败：' + e.message);
    }
  });
  $('queue-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const cid = btn.dataset.cid;
    try {
      if (act === 'resume') {
        const res = await apiPost('/api/queue/resume-now', { conversationId: cid });
        showToast(res?.ok ? '已发送续聊指令' : (res?.reason || '未发送'));
      } else if (act === 'remove') {
        await apiPost('/api/queue/remove', { conversationId: cid });
        showToast('已移除');
      }
      await refresh();
    } catch (err) {
      showError('操作失败：' + err.message);
    }
  });

  syncTheme();
  new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', syncTheme);
  window.sidecar?.onThemeChange?.(syncTheme);
  window.sidecar?.onConversationChange?.(() => refresh());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { syncTheme(); refresh(); } });

  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 3000);
})();
</script>
</body>
</html>`;
}
