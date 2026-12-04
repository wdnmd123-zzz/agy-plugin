export function createPanelHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>agy-reveal</title>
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
    --danger: #d1242f;
    --menu-shadow: 0 10px 30px rgba(0, 0, 0, 0.16), 0 1px 4px rgba(0, 0, 0, 0.08);
    --font: var(--font-family, "Google Sans", system-ui, -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif);
    --mono: var(--editor-font-family, ui-monospace, SFMono-Regular, Consolas, monospace);
  }
  :root[data-theme="light"] {
    color-scheme: light;
    --bg: var(--background, #f6f7f9);
    --card-bg: var(--card, #ffffff);
    --fg: var(--foreground, #1a1d21);
    --fg-muted: var(--muted-foreground, #616a73);
    --border-col: var(--border, rgba(0, 0, 0, 0.09));
    --accent: var(--primary, #007acc);
    --accent-fg: var(--primary-foreground, #ffffff);
    --ok: #2ea043;
    --warn: #d29922;
    --danger: #d1242f;
    --surface: color-mix(in srgb, var(--fg) 5%, transparent);
    --surface-hover: color-mix(in srgb, var(--fg) 9%, transparent);
    --menu-shadow: 0 10px 30px rgba(0, 0, 0, 0.16), 0 1px 4px rgba(0, 0, 0, 0.08);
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
    --danger: #f85149;
    --surface: color-mix(in srgb, var(--fg) 7%, transparent);
    --surface-hover: color-mix(in srgb, var(--fg) 12%, transparent);
    --menu-shadow: 0 12px 32px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.08);
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--font);
    font-size: 13px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .app {
    display: flex;
    flex-direction: column;
    height: 100%;
    max-width: 640px;
    margin: 0 auto;
    padding: 12px 12px 10px;
    gap: 10px;
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .brand-icon {
    width: 24px;
    height: 24px;
    border-radius: 7px;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .brand-title {
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .btn {
    border: 1px solid var(--border-col);
    background: var(--card-bg);
    color: var(--fg);
    border-radius: 8px;
    height: 28px;
    padding: 0 9px;
    font-size: 12px;
    font-family: inherit;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: background-color 0.12s ease, border-color 0.12s ease, opacity 0.12s ease;
    white-space: nowrap;
  }
  .btn:hover { background: var(--surface-hover); }
  .btn:active { opacity: 0.85; }
  .btn-primary {
    background: var(--accent);
    color: var(--accent-fg);
    border-color: transparent;
    font-weight: 500;
  }
  .btn-primary:hover {
    background: color-mix(in srgb, var(--accent) 88%, #000);
  }
  .btn-icon {
    width: 28px;
    padding: 0;
    justify-content: center;
  }

  .controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex-shrink: 0;
  }

  .tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    background: var(--surface);
    padding: 3px;
    border-radius: 9px;
    gap: 3px;
  }
  .tab {
    border: none;
    background: transparent;
    color: var(--fg-muted);
    font-family: inherit;
    font-size: 12px;
    font-weight: 500;
    padding: 5px 6px;
    border-radius: 7px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .tab:hover { color: var(--fg); }
  .tab.active {
    background: var(--card-bg);
    color: var(--fg);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .tab-count {
    font-size: 11px;
    padding: 0 5px;
    border-radius: 99px;
    background: var(--surface);
    color: var(--fg-muted);
    font-variant-numeric: tabular-nums;
  }
  .tab.active .tab-count {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--card-bg);
    border: 1px solid var(--border-col);
    border-radius: 9px;
    padding: 0 8px 0 10px;
    height: 33px;
    transition: border-color 0.12s ease;
  }
  .search-row:focus-within {
    border-color: var(--accent);
  }
  .search-icon {
    color: var(--fg-muted);
    display: inline-flex;
    flex-shrink: 0;
  }
  .search-input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--fg);
    font-family: inherit;
    font-size: 12.5px;
  }
  .search-input::placeholder { color: var(--fg-muted); }
  .search-go {
    border: none;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
    border-radius: 6px;
    padding: 3px 7px;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    flex-shrink: 0;
  }
  .search-go:hover {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  .search-clear {
    border: none;
    background: transparent;
    color: var(--fg-muted);
    cursor: pointer;
    padding: 2px 4px;
    font-size: 14px;
    line-height: 1;
  }
  .search-clear:hover { color: var(--fg); }

  .hint-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--fg-muted);
    padding: 0 2px;
    flex-shrink: 0;
  }

  .err-box {
    background: color-mix(in srgb, var(--danger) 12%, transparent);
    color: var(--danger);
    border: 1px solid color-mix(in srgb, var(--danger) 28%, transparent);
    border-radius: 8px;
    padding: 7px 10px;
    font-size: 12px;
    flex-shrink: 0;
  }

  .list-wrap {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding-right: 2px;
  }

  .file-row {
    background: var(--card-bg);
    border: 1px solid var(--border-col);
    border-radius: 10px;
    padding: 8px 9px;
    display: flex;
    align-items: center;
    gap: 9px;
    cursor: default;
    user-select: none;
    transition: border-color 0.12s ease, background-color 0.12s ease;
    position: relative;
  }
  .file-row:hover {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--border-col));
    background: color-mix(in srgb, var(--accent) 4%, var(--card-bg));
  }
  .file-row.ctx-active {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, var(--card-bg));
  }
  .file-row.missing {
    opacity: 0.72;
  }

  .file-icon {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    background: var(--surface);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: var(--accent);
  }
  .file-icon.dir { color: #e3a008; }
  .file-icon.img { color: #a855f7; }
  .file-icon.doc { color: #10b981; }
  .file-icon.missing { color: var(--fg-muted); }

  .file-body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .file-top {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .file-name {
    font-weight: 600;
    font-size: 12.8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badge {
    font-size: 10.5px;
    padding: 0 5px;
    border-radius: 5px;
    line-height: 1.5;
    flex-shrink: 0;
    font-weight: 500;
  }
  .badge-anchor {
    font-family: var(--mono);
    background: var(--surface);
    color: var(--fg-muted);
  }
  .badge-reply {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
  }
  .badge-write {
    background: color-mix(in srgb, var(--ok) 15%, transparent);
    color: var(--ok);
  }
  .badge-edit {
    background: color-mix(in srgb, var(--warn) 18%, transparent);
    color: var(--warn);
  }
  .badge-read {
    background: var(--surface);
    color: var(--fg-muted);
  }
  .badge-missing {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
    color: var(--danger);
  }

  .file-dir {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .row-btn {
    border: 1px solid var(--border-col);
    background: var(--surface);
    color: var(--fg);
    border-radius: 7px;
    height: 26px;
    padding: 0 8px;
    font-size: 11.5px;
    font-family: inherit;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }
  .row-btn:hover {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
  }

  .empty {
    margin: auto 0;
    padding: 28px 16px;
    text-align: center;
    color: var(--fg-muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }
  .empty-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--fg);
  }
  .empty-desc {
    font-size: 12px;
    max-width: 280px;
    line-height: 1.55;
  }

  /* Custom Right-Click Context Menu */
  .ctx-menu {
    position: fixed;
    z-index: 9999;
    min-width: 204px;
    background: var(--card-bg);
    border: 1px solid var(--border-col);
    border-radius: 10px;
    padding: 5px;
    box-shadow: var(--menu-shadow);
    display: none;
    flex-direction: column;
    gap: 2px;
    backdrop-filter: blur(12px);
  }
  .ctx-menu.open { display: flex; }
  .ctx-item {
    border: none;
    background: transparent;
    color: var(--fg);
    font-family: inherit;
    font-size: 12.5px;
    text-align: left;
    padding: 7px 9px;
    border-radius: 7px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    transition: background-color 0.1s ease;
  }
  .ctx-item:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent) 15%, transparent);
    color: var(--accent);
  }
  .ctx-item.primary {
    font-weight: 600;
  }
  .ctx-item:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }
  .ctx-sep {
    height: 1px;
    background: var(--border-col);
    margin: 3px 6px;
  }

  .toast {
    position: fixed;
    left: 50%;
    bottom: 16px;
    transform: translateX(-50%) translateY(12px);
    background: var(--fg);
    color: var(--bg);
    padding: 6px 13px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.18s ease, transform 0.18s ease;
    z-index: 10000;
    max-width: 90%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
  }
  .toast.show {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }
</style>
</head>
<body>
<div class="app">
  <div class="header">
    <div class="brand">
      <span class="brand-icon" aria-hidden="true">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>
          <path d="m12 10 3 3-3 3"/><path d="M9 13h6"/>
        </svg>
      </span>
      <span class="brand-title">agy-reveal</span>
    </div>
    <div class="header-actions">
      <button id="btn-clipboard" class="btn btn-primary" title="读取剪贴板中的 file:// 链接或本机路径并在资源管理器中定位">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>
        </svg>
        <span>定位剪贴板</span>
      </button>
      <button id="btn-refresh" class="btn btn-icon" title="刷新当前对话文件列表" aria-label="刷新">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>
        </svg>
      </button>
    </div>
  </div>

  <div class="controls">
    <div class="tabs" role="tablist">
      <button class="tab active" data-tab="reply" role="tab">回复文件 <span class="tab-count" id="cnt-reply">0</span></button>
      <button class="tab" data-tab="tool" role="tab">工具读写 <span class="tab-count" id="cnt-tool">0</span></button>
      <button class="tab" data-tab="all" role="tab">全部 <span class="tab-count" id="cnt-all">0</span></button>
    </div>
    <div class="search-row">
      <span class="search-icon" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
        </svg>
      </span>
      <input id="search-input" class="search-input" type="text" placeholder="筛选文件，或粘贴路径 / file:// 回车直接定位…" autocomplete="off" spellcheck="false" />
      <button id="btn-direct-reveal" class="search-go" hidden title="在资源管理器中定位该路径">定位</button>
      <button id="btn-clear-search" class="search-clear" hidden title="清空">&times;</button>
    </div>
  </div>

  <div class="hint-bar">
    <span>右键任意文件打开菜单 · 双击定位 · 支持 Ctrl+V</span>
    <span id="meta-status"></span>
  </div>

  <div id="err-box" class="err-box" hidden></div>

  <div id="file-list" class="list-wrap"></div>
</div>

<!-- Custom Right-Click Context Menu -->
<div id="ctx-menu" class="ctx-menu" role="menu">
  <button class="ctx-item primary" data-action="reveal" role="menuitem">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>
      <path d="m12 10 3 3-3 3"/><path d="M9 13h6"/>
    </svg>
    <span id="ctx-reveal-label">在资源管理器中显示</span>
  </button>
  <button class="ctx-item" data-action="open-dir" role="menuitem">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>
    </svg>
    <span>打开所在文件夹</span>
  </button>
  <button class="ctx-item" data-action="open" role="menuitem">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
    </svg>
    <span>用默认程序打开</span>
  </button>
  <div class="ctx-sep"></div>
  <button class="ctx-item" data-action="copy-path" role="menuitem">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
    </svg>
    <span>复制完整路径</span>
  </button>
  <button class="ctx-item" data-action="copy-dir" role="menuitem">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>
    </svg>
    <span>复制所在文件夹路径</span>
  </button>
  <button class="ctx-item" data-action="copy-name" role="menuitem">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>
    </svg>
    <span>复制文件名</span>
  </button>
  <button class="ctx-item" data-action="copy-uri" role="menuitem">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
    </svg>
    <span>复制 file:// 链接</span>
  </button>
</div>

<div id="toast" class="toast"></div>

<script>
(() => {
  const $ = (id) => document.getElementById(id);

  const IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif']);
  const DOC_EXTS = new Set(['.md', '.txt', '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.ppt', '.pptx']);

  const state = {
    tab: localStorage.getItem('agy-reveal-tab') || 'reply',
    query: '',
    items: [],
    counts: { reply: 0, tool: 0, all: 0 },
    platform: 'win32',
    found: false,
    lastFingerprint: '',
    ctxItem: null,
    ctxRowEl: null,
  };

  let toastTimer = null;

  function detectHostDark() {
    const rootStyle = getComputedStyle(document.documentElement);
    const hostBg =
      rootStyle.getPropertyValue('--background').trim() ||
      rootStyle.getPropertyValue('--color-background-primary').trim();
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
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function syncHostTheme() {
    const next = detectHostDark() ? 'dark' : 'light';
    if (document.documentElement.getAttribute('data-theme') !== next) {
      document.documentElement.setAttribute('data-theme', next);
    }
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  function showError(msg) {
    const box = $('err-box');
    if (!msg) {
      box.hidden = true;
      box.textContent = '';
      return;
    }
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

  async function copyText(text, label) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast('已复制' + label);
        return;
      }
    } catch {}
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast('已复制' + label);
    } catch {
      showToast('复制失败');
    }
    ta.remove();
  }

  function looksLikePath(str) {
    const s = (str || '').trim().replace(/^["'\`]+|["'\`]+$/g, '');
    return /^file:\\/\\//i.test(s) || /^[a-zA-Z]:[\\\\/]/.test(s) || /^\\\\\\\\[^\\\\]+\\\\[^\\\\]+/.test(s) || (state.platform !== 'win32' && s.startsWith('/'));
  }

  function fileIconSvg(item) {
    if (item.isDir) {
      return {
        cls: 'dir',
        svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
      };
    }
    if (IMG_EXTS.has(item.ext)) {
      return {
        cls: 'img',
        svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
      };
    }
    if (DOC_EXTS.has(item.ext)) {
      return {
        cls: 'doc',
        svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
      };
    }
    return {
      cls: '',
      svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>',
    };
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function filteredItems() {
    const q = state.query.trim().toLowerCase();
    return state.items.filter((item) => {
      if (state.tab === 'reply' && !item.fromReply) return false;
      if (state.tab === 'tool' && !item.fromTool) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.path.toLowerCase().includes(q) ||
        (item.label && item.label.toLowerCase().includes(q))
      );
    });
  }

  function updateTabsUi() {
    $('cnt-reply').textContent = state.counts.reply || 0;
    $('cnt-tool').textContent = state.counts.tool || 0;
    $('cnt-all').textContent = state.counts.all || 0;
    document.querySelectorAll('.tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.tab);
    });
    const explorerLabel = state.platform === 'darwin' ? '在 Finder 中显示' : '在资源管理器中显示';
    $('ctx-reveal-label').textContent = explorerLabel;
  }

  function renderList() {
    updateTabsUi();
    const list = $('file-list');
    const items = filteredItems();

    if (!state.found && state.items.length === 0) {
      list.innerHTML =
        '<div class="empty">' +
        '<div class="empty-title">等待关联当前对话</div>' +
        '<div class="empty-desc">打开任意对话后会自动列出 AGY 回复里的本机文件；你也可以直接点击右上角「定位剪贴板」。</div>' +
        '</div>';
      return;
    }

    if (items.length === 0) {
      const emptyTitle = state.query.trim()
        ? '没有匹配的文件'
        : state.tab === 'reply'
          ? '本对话回复中暂未检测到本机文件'
          : '暂无工具读写记录';
      const emptyDesc = state.query.trim() && looksLikePath(state.query)
        ? '按下回车或点击「定位」即可直接在资源管理器中打开该路径。'
        : state.tab === 'reply' && (state.counts.tool || 0) > 0
          ? '可切换到「工具读写」查看 Agent 读写过的文件，或点击右上角「定位剪贴板」。'
          : '当 AGY 发送 file:// 链接或本机路径后，文件会自动出现在这里；也可复制路径后点「定位剪贴板」。';
      list.innerHTML =
        '<div class="empty">' +
        '<div class="empty-title">' + escapeHtml(emptyTitle) + '</div>' +
        '<div class="empty-desc">' + escapeHtml(emptyDesc) + '</div>' +
        '</div>';
      return;
    }

    const prevScroll = list.scrollTop;
    const frag = document.createDocumentFragment();

    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'file-row' + (item.exists ? '' : ' missing');
      row.title = item.path + (item.exists ? '' : '（文件已不存在）');
      row.dataset.path = item.path;

      const icon = fileIconSvg(item);
      const badges = [];
      if (item.anchor) {
        badges.push('<span class="badge badge-anchor">#' + escapeHtml(item.anchor) + '</span>');
      }
      if (state.tab === 'all' && item.fromReply) {
        badges.push('<span class="badge badge-reply">回复</span>');
      }
      if (state.tab !== 'reply' && Array.isArray(item.toolActions) && item.toolActions.length > 0) {
        if (item.toolActions.includes('write')) badges.push('<span class="badge badge-write">写</span>');
        if (item.toolActions.includes('edit')) badges.push('<span class="badge badge-edit">改</span>');
        if (item.toolActions.includes('read') && !item.toolActions.includes('write') && !item.toolActions.includes('edit')) {
          badges.push('<span class="badge badge-read">读</span>');
        }
      }
      if (!item.exists) {
        badges.push('<span class="badge badge-missing">已不存在</span>');
      }

      row.innerHTML =
        '<span class="file-icon ' + (item.exists ? icon.cls : 'missing') + '">' + icon.svg + '</span>' +
        '<div class="file-body">' +
          '<div class="file-top">' +
            '<span class="file-name">' + escapeHtml(item.name) + '</span>' +
            badges.join('') +
          '</div>' +
          '<div class="file-dir">' + escapeHtml(item.dir) + '</div>' +
        '</div>' +
        '<div class="row-actions">' +
          '<button class="row-btn" data-quick-reveal="1" title="在资源管理器中定位并选中">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>' +
            '</svg>' +
            '<span>定位</span>' +
          '</button>' +
        '</div>';

      row.querySelector('[data-quick-reveal]').addEventListener('click', (e) => {
        e.stopPropagation();
        closeContextMenu();
        runAction('reveal', item);
      });

      row.addEventListener('dblclick', (e) => {
        e.preventDefault();
        closeContextMenu();
        runAction('reveal', item);
      });

      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openContextMenu(e.clientX, e.clientY, item, row);
      });

      frag.appendChild(row);
    }

    list.innerHTML = '';
    list.appendChild(frag);
    list.scrollTop = prevScroll;
  }

  function openContextMenu(x, y, item, rowEl) {
    closeContextMenu();
    state.ctxItem = item;
    state.ctxRowEl = rowEl;
    if (rowEl) rowEl.classList.add('ctx-active');

    const menu = $('ctx-menu');
    menu.querySelector('[data-action="reveal"]').disabled = !item.exists && !item.parentExists;
    menu.querySelector('[data-action="open-dir"]').disabled = !item.exists && !item.parentExists;
    menu.querySelector('[data-action="open"]').disabled = !item.exists;

    menu.classList.add('open');
    const rect = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(6, Math.min(x, vw - rect.width - 8));
    const top = Math.max(6, Math.min(y, vh - rect.height - 8));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  function closeContextMenu() {
    $('ctx-menu').classList.remove('open');
    if (state.ctxRowEl) {
      state.ctxRowEl.classList.remove('ctx-active');
      state.ctxRowEl = null;
    }
    state.ctxItem = null;
  }

  async function runAction(action, item) {
    if (!item) return;
    if (action === 'copy-path') return copyText(item.path, '完整路径');
    if (action === 'copy-dir') return copyText(item.isDir ? item.path : item.dir, '文件夹路径');
    if (action === 'copy-name') return copyText(item.name, '文件名');
    if (action === 'copy-uri') return copyText(item.fileUri, ' file:// 链接');

    const endpoint =
      action === 'reveal' ? '/api/reveal' :
      action === 'open-dir' ? '/api/open-dir' :
      action === 'open' ? '/api/open' : null;
    if (!endpoint) return;

    try {
      const res = await apiPost(endpoint, { path: item.path });
      if (!res.ok) {
        showToast(res.error || '操作失败');
        return;
      }
      if (res.note) {
        showToast(res.note);
      } else if (action === 'reveal') {
        showToast('已在资源管理器定位：' + item.name);
      } else if (action === 'open-dir') {
        showToast('已打开文件夹');
      } else if (action === 'open') {
        showToast('已用默认程序打开：' + item.name);
      }
    } catch (err) {
      showToast('操作失败：' + err.message);
    }
  }

  async function revealClipboard(directText = '') {
    try {
      const res = await apiPost('/api/reveal-clipboard', directText ? { text: directText } : {});
      if (!res.ok) {
        showToast(res.error || '未识别到路径');
        return;
      }
      showToast(res.note || ('已定位：' + (res.name || res.target)));
    } catch (err) {
      showToast('定位失败：' + err.message);
    }
  }

  async function refresh(force = false) {
    try {
      const conv = currentConvId();
      const qs = new URLSearchParams();
      if (conv) qs.set('conversationId', conv);
      const data = await apiGet('/api/files' + (qs.toString() ? '?' + qs.toString() : ''));
      showError('');

      state.platform = data.platform || 'win32';
      state.found = !!data.found;
      state.counts = data.counts || { reply: 0, tool: 0, all: 0 };

      const fp = JSON.stringify([
        data.conversationId,
        data.found,
        data.transcriptMtimeMs,
        data.transcriptSize,
        (data.items || []).map((x) => [x.path, x.exists, x.fromReply, x.fromTool, x.anchor]),
      ]);

      $('meta-status').textContent = data.found ? ('共 ' + (data.counts?.all || 0) + ' 项') : '';

      if (force || fp !== state.lastFingerprint) {
        // Avoid disrupting an open context menu during background polling
        if (!force && state.ctxItem) return;
        state.lastFingerprint = fp;
        state.items = data.items || [];
        renderList();
      }
    } catch (err) {
      showError('读取文件列表失败：' + err.message);
    }
  }

  // Event bindings
  $('ctx-menu').addEventListener('click', (e) => {
    const btn = e.target.closest('.ctx-item');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.action;
    const item = state.ctxItem;
    closeContextMenu();
    runAction(action, item);
  });

  document.addEventListener('click', () => closeContextMenu());
  document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest('.file-row')) closeContextMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeContextMenu();
  });
  window.addEventListener('blur', () => closeContextMenu());
  $('file-list').addEventListener('scroll', () => {
    if (state.ctxItem) closeContextMenu();
  });

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeContextMenu();
      state.tab = btn.dataset.tab;
      try { localStorage.setItem('agy-reveal-tab', state.tab); } catch {}
      renderList();
    });
  });

  const searchInput = $('search-input');
  function syncSearchButtons() {
    const val = searchInput.value;
    $('btn-clear-search').hidden = !val;
    $('btn-direct-reveal').hidden = !looksLikePath(val);
  }
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    syncSearchButtons();
    renderList();
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && looksLikePath(searchInput.value)) {
      e.preventDefault();
      revealClipboard(searchInput.value);
    }
  });
  $('btn-direct-reveal').addEventListener('click', () => {
    revealClipboard(searchInput.value);
  });
  $('btn-clear-search').addEventListener('click', () => {
    searchInput.value = '';
    state.query = '';
    syncSearchButtons();
    renderList();
    searchInput.focus();
  });

  $('btn-clipboard').addEventListener('click', () => revealClipboard());
  $('btn-refresh').addEventListener('click', () => refresh(true));

  // Global Ctrl+V inside panel immediately reveals pasted path/URI when search input isn't focused
  document.addEventListener('paste', (e) => {
    if (document.activeElement === searchInput) return;
    const text = e.clipboardData?.getData('text') || '';
    if (text.trim()) {
      e.preventDefault();
      revealClipboard(text);
    }
  });

  syncHostTheme();
  new MutationObserver(() => syncHostTheme()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'class'],
  });
  if (document.head) {
    new MutationObserver(() => syncHostTheme()).observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', syncHostTheme);
  if (typeof window.sidecar?.onThemeChange === 'function') {
    window.sidecar.onThemeChange(syncHostTheme);
  }

  if (typeof window.sidecar?.onConversationChange === 'function') {
    window.sidecar.onConversationChange(() => {
      closeContextMenu();
      refresh(true);
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      syncHostTheme();
      refresh(false);
    }
  });

  refresh(true);
  setInterval(() => {
    if (!document.hidden) refresh(false);
  }, 2500);
})();
</script>
</body>
</html>`;
}
