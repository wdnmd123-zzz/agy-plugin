export function createPanelHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>agy-pulse</title>
<script src="/preload.js"></script>
<style>
  :root {
    color-scheme: light dark;
    --bg: var(--background, #f6f7f9);
    --card-bg: var(--card, #ffffff);
    --fg: var(--foreground, #1a1d21);
    --fg-muted: var(--muted-foreground, #616a73);
    --border-col: var(--border, rgba(0, 0, 0, 0.09));
    --accent: var(--primary, #007acc);
    --accent-fg: var(--primary-foreground, #ffffff);
    --surface: color-mix(in srgb, var(--fg) 5%, transparent);
    --surface-hover: color-mix(in srgb, var(--fg) 9%, transparent);
    --ok: #2ea043;
    --warn: #d29922;
    --off: color-mix(in srgb, var(--fg) 32%, transparent);
    --font: var(--font-family, "Google Sans", system-ui, -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif);
    --mono: var(--editor-font-family, ui-monospace, SFMono-Regular, Consolas, monospace);
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme-mode="light"]) {
      --bg: var(--background, #141518);
      --card-bg: var(--card, #1d1f24);
      --fg: var(--foreground, #e8eaed);
      --fg-muted: var(--muted-foreground, #9aa0a6);
      --border-col: var(--border, rgba(255, 255, 255, 0.1));
      --accent: var(--primary, #4da3ff);
      --accent-fg: var(--primary-foreground, #0b1220);
      --ok: #3fb950;
      --warn: #e3b341;
      --surface: color-mix(in srgb, var(--fg) 7%, transparent);
      --surface-hover: color-mix(in srgb, var(--fg) 12%, transparent);
    }
  }
  :root[data-theme="dark"] {
    color-scheme: dark;
    --ok: #3fb950;
    --warn: #e3b341;
    --surface: color-mix(in srgb, var(--fg) 7%, transparent);
    --surface-hover: color-mix(in srgb, var(--fg) 12%, transparent);
  }
  :root[data-theme-mode="dark"] {
    color-scheme: dark;
    --bg: #141518;
    --card-bg: #1d1f24;
    --fg: #e8eaed;
    --fg-muted: #9aa0a6;
    --border-col: rgba(255, 255, 255, 0.1);
    --accent: #4da3ff;
    --accent-fg: #0b1220;
    --ok: #3fb950;
    --warn: #e3b341;
    --surface: rgba(255, 255, 255, 0.06);
    --surface-hover: rgba(255, 255, 255, 0.11);
    --off: rgba(255, 255, 255, 0.34);
  }
  :root[data-theme-mode="light"] {
    color-scheme: light;
    --bg: #f6f7f9;
    --card-bg: #ffffff;
    --fg: #1a1d21;
    --fg-muted: #616a73;
    --border-col: rgba(0, 0, 0, 0.09);
    --accent: #007acc;
    --accent-fg: #ffffff;
    --ok: #2ea043;
    --warn: #d29922;
    --surface: rgba(0, 0, 0, 0.045);
    --surface-hover: rgba(0, 0, 0, 0.085);
    --off: rgba(0, 0, 0, 0.3);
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
    transition: background-color 0.16s ease, color 0.16s ease;
  }
  .wrap {
    max-width: 520px;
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
    padding: 2px 2px 4px;
  }
  .title-box {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .header-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }
  .title {
    font-size: 15px;
    font-weight: 600;
    margin: 0;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .theme-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px solid var(--border-col);
    background: var(--surface);
    color: var(--fg-muted);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
    transition: background 0.14s, color 0.14s, border-color 0.14s;
  }
  .theme-btn:hover {
    background: var(--surface-hover);
    color: var(--fg);
  }
  .theme-btn svg {
    width: 12px;
    height: 12px;
    flex: none;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    background: var(--surface);
    color: var(--fg-muted);
    white-space: nowrap;
  }
  .pill.on {
    background: color-mix(in srgb, var(--ok) 15%, transparent);
    color: var(--ok);
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--off);
  }
  .pill.on .dot {
    background: var(--ok);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 22%, transparent);
  }
  .card {
    background: var(--card-bg);
    border: 1px solid var(--border-col);
    border-radius: 10px;
    padding: 12px 13px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .card-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-muted);
    letter-spacing: 0.02em;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .row-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .row-label {
    font-size: 13px;
    font-weight: 500;
    color: var(--fg);
  }
  .row-desc {
    font-size: 11.5px;
    color: var(--fg-muted);
  }
  .divider {
    height: 1px;
    background: var(--border-col);
    margin: 2px 0;
  }
  .switch {
    position: relative;
    display: inline-block;
    width: 40px;
    height: 22px;
    flex: none;
  }
  .switch input {
    opacity: 0;
    width: 0;
    height: 0;
  }
  .slider {
    position: absolute;
    inset: 0;
    cursor: pointer;
    border-radius: 999px;
    background: color-mix(in srgb, var(--fg) 22%, transparent);
    transition: background 0.18s ease;
  }
  .slider::before {
    content: "";
    position: absolute;
    left: 3px;
    top: 3px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #ffffff;
    box-shadow: 0 1px 2px rgba(0,0,0,0.28);
    transition: transform 0.18s ease;
  }
  .switch input:checked + .slider {
    background: var(--ok);
  }
  .switch input:checked + .slider::before {
    transform: translateX(18px);
  }
  .switch input:disabled + .slider {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .sub-disabled {
    opacity: 0.52;
  }
  .presets {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .preset-btn {
    border: 1px solid var(--border-col);
    background: var(--surface);
    color: var(--fg);
    border-radius: 7px;
    padding: 6px 6px;
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1px;
    transition: background 0.14s, border-color 0.14s, color 0.14s;
  }
  .preset-btn:hover { background: var(--surface-hover); }
  .preset-btn .p-sub { font-size: 10.5px; color: var(--fg-muted); }
  .preset-btn.active {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
    font-weight: 600;
  }
  .preset-btn.active .p-sub {
    color: var(--accent);
    opacity: 0.88;
  }
  .num-ctrl {
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--border-col);
    border-radius: 7px;
    background: var(--surface);
    overflow: hidden;
    flex: none;
  }
  .num-btn {
    width: 26px;
    height: 26px;
    border: 0;
    background: transparent;
    color: var(--fg);
    font-size: 14px;
    cursor: pointer;
    display: grid;
    place-items: center;
  }
  .num-btn:hover { background: var(--surface-hover); }
  .num-input {
    width: 48px;
    height: 26px;
    border: 0;
    background: transparent;
    color: var(--fg);
    font-family: var(--mono);
    font-size: 12.5px;
    text-align: center;
    outline: none;
    -moz-appearance: textfield;
  }
  .num-input::-webkit-outer-spin-button,
  .num-input::-webkit-inner-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
  .unit {
    font-size: 11.5px;
    color: var(--fg-muted);
    min-width: 16px;
  }
  .num-wrap {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: none;
  }
  .stats-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 7px;
  }
  .stat-box {
    background: var(--surface);
    border-radius: 8px;
    padding: 8px 9px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .stat-label {
    font-size: 11px;
    color: var(--fg-muted);
  }
  .stat-val {
    font-family: var(--mono);
    font-size: 13.5px;
    font-weight: 600;
    color: var(--fg);
  }
  .stat-sub {
    font-size: 10.5px;
    color: var(--fg-muted);
    font-family: var(--mono);
  }
  .bar {
    height: 4px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--fg) 12%, transparent);
    overflow: hidden;
    margin-top: 2px;
  }
  .bar-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
    width: 0%;
    transition: width 0.25s ease, background 0.25s ease;
  }
  .bar-fill.warn { background: var(--warn); }
  .bar-fill.hit { background: var(--ok); }
  .foot-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--fg-muted);
    gap: 8px;
  }
  .ghost-btn {
    border: 1px solid var(--border-col);
    background: transparent;
    color: var(--fg-muted);
    border-radius: 6px;
    padding: 3px 8px;
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
  }
  .ghost-btn:hover {
    background: var(--surface-hover);
    color: var(--fg);
  }
  .primary-btn {
    border: 0;
    background: var(--accent);
    color: var(--accent-fg);
    border-radius: 6px;
    padding: 5px 10px;
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .primary-btn:hover { opacity: 0.92; }
  details summary {
    cursor: pointer;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-muted);
    user-select: none;
  }
  details summary::-webkit-details-marker { display: none; }
  details summary::after {
    content: "展开";
    font-weight: 400;
    font-size: 11px;
  }
  details[open] summary::after { content: "收起"; }
  textarea {
    width: 100%;
    min-height: 70px;
    resize: vertical;
    margin-top: 8px;
    padding: 8px 9px;
    border-radius: 7px;
    border: 1px solid var(--border-col);
    background: var(--surface);
    color: var(--fg);
    font-family: var(--font);
    font-size: 12px;
    line-height: 1.5;
    outline: none;
  }
  textarea:focus {
    border-color: var(--accent);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 8px;
  }
  .toast {
    font-size: 11px;
    color: var(--ok);
    opacity: 0;
    transition: opacity 0.18s ease;
  }
  .toast.show { opacity: 1; }
  .err {
    font-size: 11.5px;
    color: #f87171;
    background: color-mix(in srgb, #e5534b 15%, transparent);
    border-radius: 7px;
    padding: 7px 9px;
  }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div class="title-box">
      <h1 class="title">agy-pulse</h1>
      <span id="save-toast" class="toast">已保存</span>
    </div>
    <div class="header-right">
      <button id="btn-theme" type="button" class="theme-btn" title="切换主题（自动 / 深色 / 浅色）">
        <span id="theme-icon"></span>
        <span id="theme-label">自动</span>
      </button>
      <span id="status-pill" class="pill"><span class="dot"></span><span id="status-text">已关闭</span></span>
    </div>
  </div>

  <div id="err-box" class="err" hidden></div>

  <div class="card">
    <div class="row">
      <div class="row-text">
        <span class="row-label">启用进度播报</span>
        <span class="row-desc">关闭后立即停用全部 Hook 与进度规范注入</span>
      </div>
      <label class="switch" aria-label="启用进度播报">
        <input id="toggle-enabled" type="checkbox" />
        <span class="slider"></span>
      </label>
    </div>
    <div class="divider"></div>
    <div id="rule-row" class="row">
      <div class="row-text">
        <span class="row-label">新会话注入首轮汇报规范</span>
        <span class="row-desc">仅总开关开启时在 SessionStart 注入一次</span>
      </div>
      <label class="switch" aria-label="新会话注入首轮汇报规范">
        <input id="toggle-rule" type="checkbox" />
        <span class="slider"></span>
      </label>
    </div>
  </div>

  <div class="card">
    <div class="card-title">
      <span>触发阈值（任一条件满足即轻推）</span>
    </div>
    <div class="presets">
      <button type="button" class="preset-btn" data-preset="standard">
        <span>标准</span>
        <span class="p-sub">5轮 / 60s</span>
      </button>
      <button type="button" class="preset-btn" data-preset="relaxed">
        <span>宽松</span>
        <span class="p-sub">8轮 / 120s</span>
      </button>
      <button type="button" class="preset-btn" data-preset="minimal">
        <span>极简</span>
        <span class="p-sub">12轮 / 180s</span>
      </button>
    </div>

    <div class="row">
      <div class="row-text">
        <span class="row-label">连续静默轮次</span>
        <span class="row-desc">空正文调用工具达到该轮次触发</span>
      </div>
      <div class="num-wrap">
        <div class="num-ctrl">
          <button type="button" class="num-btn" data-step="turnThreshold" data-delta="-1">−</button>
          <input id="in-turns" class="num-input" type="number" min="1" max="50" />
          <button type="button" class="num-btn" data-step="turnThreshold" data-delta="1">+</button>
        </div>
        <span class="unit">轮</span>
      </div>
    </div>

    <div class="row">
      <div class="row-text">
        <span class="row-label">静默等待时间</span>
        <span class="row-desc">至少静默 1 轮且间隔超该秒数触发</span>
      </div>
      <div class="num-wrap">
        <div class="num-ctrl">
          <button type="button" class="num-btn" data-step="secondsThreshold" data-delta="-15">−</button>
          <input id="in-seconds" class="num-input" type="number" min="10" max="1800" step="5" />
          <button type="button" class="num-btn" data-step="secondsThreshold" data-delta="15">+</button>
        </div>
        <span class="unit">秒</span>
      </div>
    </div>

    <div class="row">
      <div class="row-text">
        <span class="row-label">单段最多轻推</span>
        <span class="row-desc">模型开口后自动清零，避免刷屏</span>
      </div>
      <div class="num-wrap">
        <div class="num-ctrl">
          <button type="button" class="num-btn" data-step="maxNudges" data-delta="-1">−</button>
          <input id="in-max" class="num-input" type="number" min="1" max="10" />
          <button type="button" class="num-btn" data-step="maxNudges" data-delta="1">+</button>
        </div>
        <span class="unit">次</span>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-title">
      <span>当前会话监测</span>
      <button id="btn-refresh" type="button" class="ghost-btn">刷新</button>
    </div>
    <div class="stats-grid">
      <div class="stat-box">
        <span class="stat-label">连续静默</span>
        <span id="st-turns" class="stat-val">0 / 8</span>
        <div class="bar"><div id="bar-turns" class="bar-fill"></div></div>
      </div>
      <div class="stat-box">
        <span class="stat-label">静默时长</span>
        <span id="st-secs" class="stat-val">0s</span>
        <div class="bar"><div id="bar-secs" class="bar-fill"></div></div>
      </div>
      <div class="stat-box">
        <span class="stat-label">本会话轻推</span>
        <span id="st-conv-nudges" class="stat-val">0 次</span>
        <span id="st-stretch" class="stat-sub">本段 0/1</span>
      </div>
    </div>
    <div class="foot-row">
      <span id="st-global">全机累计：—</span>
      <span id="st-model"></span>
    </div>
  </div>

  <div class="card">
    <details id="text-details">
      <summary>轻推提示文案（可自定义）</summary>
      <textarea id="in-text" maxlength="300"></textarea>
      <div class="actions">
        <button id="btn-reset" type="button" class="ghost-btn">恢复全部默认</button>
        <button id="btn-save-text" type="button" class="primary-btn">保存文案</button>
      </div>
    </details>
  </div>
</div>

<script>
(() => {
  const PRESETS = {
    standard: { turnThreshold: 5, secondsThreshold: 60, maxNudges: 1 },
    relaxed: { turnThreshold: 8, secondsThreshold: 120, maxNudges: 1 },
    minimal: { turnThreshold: 12, secondsThreshold: 180, maxNudges: 1 },
  };
  const THEME_ORDER = ['auto', 'dark', 'light'];
  const THEME_META = {
    auto: {
      label: '自动',
      icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="5.5"/><path d="M8 2.5A5.5 5.5 0 0 1 8 13.5Z" fill="currentColor" stroke="none"/></svg>',
    },
    dark: {
      label: '深色',
      icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M13 9.7A5.5 5.5 0 0 1 6.3 3a5.5 5.5 0 1 0 6.7 6.7Z"/></svg>',
    },
    light: {
      label: '浅色',
      icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/></svg>',
    },
  };

  const $ = (id) => document.getElementById(id);
  const state = {
    settings: null,
    theme: localStorage.getItem('agy-pulse-theme') || 'auto',
    textDirty: false,
    saving: false,
  };
  let toastTimer = null;

  function detectHostDark() {
    const hostBg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
    if (hostBg) {
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--background)';
      document.documentElement.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      const nums = (c.match(/[\\d.]+/g) || []).map(Number);
      if (nums.length >= 3) {
        const scale = c.startsWith('color(') ? 1 : 255;
        const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        return lum < 0.45;
      }
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function applyTheme(mode) {
    const valid = THEME_ORDER.includes(mode) ? mode : 'auto';
    state.theme = valid;
    try { localStorage.setItem('agy-pulse-theme', valid); } catch {}

    if (valid === 'auto') {
      document.documentElement.removeAttribute('data-theme-mode');
      document.documentElement.setAttribute('data-theme', detectHostDark() ? 'dark' : 'light');
    } else {
      document.documentElement.setAttribute('data-theme-mode', valid);
      document.documentElement.setAttribute('data-theme', valid);
    }

    const meta = THEME_META[valid];
    $('theme-icon').innerHTML = meta.icon;
    $('theme-label').textContent = meta.label;
  }

  function showToast(msg = '已保存') {
    const el = $('save-toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1400);
  }

  function showError(msg) {
    const box = $('err-box');
    if (!msg) { box.hidden = true; box.textContent = ''; return; }
    box.hidden = false;
    box.textContent = msg;
  }

  function currentConvId() {
    const params = new URLSearchParams(window.location.search);
    return window.sidecar?.conversationId || params.get('conversationId') || '';
  }

  function getAuthHeaders() {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token') || window.sidecar?.token || '';
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['X-Sidecar-Token'] = token;
    return headers;
  }

  async function apiGet(path) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const res = await f(path, { method: 'GET' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function apiPost(path, body = {}) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const res = await f(path, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function renderSettings(s) {
    state.settings = s;
    applyTheme(s.theme || 'auto');

    $('toggle-enabled').checked = !!s.enabled;
    $('toggle-rule').checked = !!s.firstTurnRule;
    $('toggle-rule').disabled = !s.enabled;
    $('rule-row').classList.toggle('sub-disabled', !s.enabled);

    const pill = $('status-pill');
    pill.classList.toggle('on', !!s.enabled);
    $('status-text').textContent = s.enabled ? '已开启' : '已关闭';

    if (document.activeElement !== $('in-turns')) $('in-turns').value = s.turnThreshold;
    if (document.activeElement !== $('in-seconds')) $('in-seconds').value = s.secondsThreshold;
    if (document.activeElement !== $('in-max')) $('in-max').value = s.maxNudges;
    if (!state.textDirty) $('in-text').value = s.nudgeText || '';

    document.querySelectorAll('.preset-btn').forEach((btn) => {
      const p = PRESETS[btn.dataset.preset];
      const match =
        p &&
        p.turnThreshold === s.turnThreshold &&
        p.secondsThreshold === s.secondsThreshold &&
        p.maxNudges === s.maxNudges;
      btn.classList.toggle('active', !!match);
    });
  }

  function setBar(el, pct) {
    const clamped = Math.max(0, Math.min(100, pct));
    el.style.width = clamped + '%';
    el.classList.toggle('hit', clamped >= 100);
    el.classList.toggle('warn', clamped >= 70 && clamped < 100);
  }

  function renderTelemetry(data) {
    const s = data.settings;
    const cur = data.current || {};
    const g = data.globalStats || {};

    const turns = cur.silentTurns || 0;
    const secs = cur.silentSeconds || 0;
    $('st-turns').textContent = turns + ' / ' + s.turnThreshold;
    $('st-secs').textContent = secs + 's / ' + s.secondsThreshold + 's';
    $('st-conv-nudges').textContent = (cur.tailNudgeCount || 0) + ' 次';
    $('st-stretch').textContent = '本段 ' + (cur.nudgesInStretch || 0) + '/' + s.maxNudges;

    setBar($('bar-turns'), (turns / Math.max(1, s.turnThreshold)) * 100);
    setBar($('bar-secs'), (secs / Math.max(1, s.secondsThreshold)) * 100);

    $('st-global').textContent =
      '全机累计：' + (g.sessionsWithNudge || 0) + ' 个会话 · ' + (g.totalNudges || 0) + ' 次轻推';
    $('st-model').textContent = cur.lastModel ? cur.lastModel : '';
  }

  async function refresh(force = false) {
    try {
      const conv = currentConvId();
      const qs = new URLSearchParams();
      if (conv) qs.set('conversationId', conv);
      if (force) qs.set('force', '1');
      const url = '/api/state' + (qs.toString() ? '?' + qs.toString() : '');
      const data = await apiGet(url);
      showError('');
      renderSettings(data.settings);
      renderTelemetry(data);
    } catch (e) {
      showError('读取状态失败：' + e.message);
    }
  }

  async function savePatch(patch, toastText = '已保存') {
    if (state.saving) return;
    state.saving = true;
    try {
      const res = await apiPost('/api/settings', patch);
      showError('');
      if (res?.settings) renderSettings(res.settings);
      showToast(toastText);
      refresh(false);
    } catch (e) {
      showError('保存失败：' + e.message);
    } finally {
      state.saving = false;
    }
  }

  $('btn-theme').addEventListener('click', () => {
    const idx = THEME_ORDER.indexOf(state.theme);
    const next = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
    applyTheme(next);
    savePatch({ theme: next }, '已切换为' + THEME_META[next].label);
  });

  $('toggle-enabled').addEventListener('change', (e) => {
    savePatch({ enabled: e.target.checked }, e.target.checked ? '已开启' : '已关闭');
  });

  $('toggle-rule').addEventListener('change', (e) => {
    savePatch({ firstTurnRule: e.target.checked });
  });

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = PRESETS[btn.dataset.preset];
      if (preset) savePatch(preset, '已应用预设');
    });
  });

  document.querySelectorAll('.num-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.settings) return;
      const key = btn.dataset.step;
      const delta = Number(btn.dataset.delta);
      const nextVal = Number(state.settings[key] || 0) + delta;
      savePatch({ [key]: nextVal });
    });
  });

  [
    ['in-turns', 'turnThreshold'],
    ['in-seconds', 'secondsThreshold'],
    ['in-max', 'maxNudges'],
  ].forEach(([id, key]) => {
    $(id).addEventListener('change', (e) => {
      const val = Number(e.target.value);
      if (Number.isFinite(val)) savePatch({ [key]: val });
    });
  });

  $('in-text').addEventListener('input', () => { state.textDirty = true; });
  $('btn-save-text').addEventListener('click', async () => {
    state.textDirty = false;
    await savePatch({ nudgeText: $('in-text').value }, '文案已保存');
  });

  $('btn-reset').addEventListener('click', async () => {
    try {
      state.textDirty = false;
      const res = await apiPost('/api/reset', {});
      if (res?.settings) renderSettings(res.settings);
      showToast('已恢复默认');
      refresh(true);
    } catch (e) {
      showError('重置失败：' + e.message);
    }
  });

  $('btn-refresh').addEventListener('click', () => refresh(true));

  applyTheme(state.theme);
  new MutationObserver(() => {
    if (state.theme === 'auto') applyTheme('auto');
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'class'],
  });
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', () => {
    if (state.theme === 'auto') applyTheme('auto');
  });

  if (typeof window.sidecar?.onConversationChange === 'function') {
    window.sidecar.onConversationChange(() => refresh(false));
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh(false);
  });

  refresh(true);
  setInterval(() => {
    if (!document.hidden) refresh(false);
  }, 3000);
})();
</script>
</body>
</html>`;
}
