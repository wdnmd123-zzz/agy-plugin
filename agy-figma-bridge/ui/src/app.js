import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

const KEEP_SENTINEL = '__KEEP_SECRET__';
const FIGMA_TOKENS_URL = 'https://www.figma.com/developers/api#access-tokens';
const rootEl = document.getElementById('root');
const app = new App({ name: 'agy-figma-bridge', version: '1.0.0' }, {});

const state = {
  dash: null,
  tab: 'overview',
  hostCaps: {},
  busy: false,
  healthChecking: false,
  toast: null,
  toastTimer: null,
  confirmModal: null,
  // Browser tab
  urlInput: '',
  structure: null,
  structureLoading: false,
  structureError: '',
  activePageId: '',
  frameSearch: '',
  previews: {},
  previewLoading: new Set(),
  // Config tab
  cfgLoaded: false,
  cfgReveal: false,
  cfgTokenInput: '',
  cfgKeepToken: true,
  cfgBinPath: '',
  cfgFormat: 'tree',
  cfgImageDir: '',
  cfgProxy: '',
  cfgNoTelemetry: false,
  cfgSkipImageDownloads: false,
  cfgExpiresDays: 90,
  cfgTestResult: null,
  cfgTesting: false,
  cfgError: '',
};

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg, isError = false) {
  state.toast = { msg, isError };
  if (state.toastTimer) clearTimeout(state.toastTimer);
  render();
  state.toastTimer = setTimeout(() => {
    state.toast = null;
    render();
  }, 3200);
}

async function copyText(text, label = '已复制') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    showToast('复制失败，请手动复制', true);
  }
}

async function callTool(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  if (res?.isError) {
    throw new Error(res?.content?.[0]?.text || '调用失败');
  }
  return res;
}

function formatTime(iso) {
  if (!iso) return '未知';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function activeBookmark() {
  const list = state.dash?.bookmarks || [];
  return list.find((b) => b.fileKey === state.dash?.activeFileKey) || list[0] || null;
}

async function refreshDashboard() {
  state.busy = true;
  render();
  try {
    const res = await callTool('app_load_dashboard', {});
    if (res?.structuredContent) state.dash = res.structuredContent;
  } catch (err) {
    showToast(err.message, true);
  } finally {
    state.busy = false;
    render();
  }
}

async function runHealthCheck() {
  state.healthChecking = true;
  render();
  try {
    const bm = activeBookmark();
    const res = await callTool('app_health_check', { fileKey: bm?.fileKey || '' });
    if (res?.structuredContent) state.dash = res.structuredContent;
    const h = res?.structuredContent?.health;
    if (h) {
      const ok = h.api?.ok && h.stdio?.ok;
      showToast(ok ? 'Figma API 与本地 MCP 联调全部通过！' : '部分检测项未通过，请查看详情', !ok);
    }
  } catch (err) {
    showToast(err.message, true);
  } finally {
    state.healthChecking = false;
    render();
  }
}

async function loadStructure(fileKey) {
  if (!fileKey) return;
  state.structureLoading = true;
  state.structureError = '';
  render();
  try {
    const res = await callTool('app_fetch_structure', { fileKey });
    const sc = res?.structuredContent;
    if (sc?.structure) {
      state.structure = sc.structure;
      state.activePageId = sc.structure.pages?.[0]?.id || '';
      if (state.dash) {
        state.dash.activeFileKey = fileKey;
        const bm = state.dash.bookmarks?.find((b) => b.fileKey === fileKey);
        if (bm && sc.structure.fileName) bm.name = sc.structure.fileName;
      }
    }
  } catch (err) {
    state.structureError = err.message;
  } finally {
    state.structureLoading = false;
    render();
  }
}

async function previewNode(fileKey, nodeId) {
  const key = `${fileKey}:${nodeId}`;
  state.previewLoading.add(key);
  render();
  try {
    const res = await callTool('app_preview_node', { fileKey, nodeId });
    if (res?.structuredContent) {
      state.previews[key] = res.structuredContent;
    }
  } catch (err) {
    state.previews[key] = { previewError: err.message };
  } finally {
    state.previewLoading.delete(key);
    render();
  }
}

async function loadConfigForm(revealToken = false) {
  try {
    const res = await callTool('app_get_config_detail', { revealToken });
    const sc = res?.structuredContent;
    if (!sc) return;
    state.cfgLoaded = true;
    state.cfgReveal = Boolean(sc.revealed);
    state.cfgTokenInput = revealToken ? (sc.tokenValue || '') : '';
    state.cfgKeepToken = !revealToken && Boolean(sc.hasToken);
    state.cfgBinPath = sc.config?.binPath || '';
    state.cfgFormat = sc.config?.format || 'tree';
    state.cfgImageDir = sc.config?.imageDir || '';
    state.cfgProxy = sc.config?.proxy || '';
    state.cfgNoTelemetry = Boolean(sc.config?.noTelemetry);
    state.cfgSkipImageDownloads = Boolean(sc.config?.skipImageDownloads);
    state.cfgExpiresDays = state.dash?.tokenMeta?.expiresDays || 90;
    state.cfgError = '';
  } catch (err) {
    state.cfgError = err.message;
  }
  render();
}

async function openFileInHost(filePath) {
  if (!filePath) return;
  const uri = 'file:///' + String(filePath).replace(/\\/g, '/').replace(/^\/+/, '');
  try {
    const res = await app.request(
      { method: 'com.google.antigravity/toggle-aux-pane', params: { tabType: 'fileView', uri } },
      z.object({ isError: z.boolean().optional() }).passthrough()
    );
    if (res?.isError) await copyText(filePath, '已复制路径');
  } catch {
    await copyText(filePath, '已复制路径');
  }
}

function buildNodeLink(fileKey, nodeId) {
  return `https://www.figma.com/design/${fileKey}?node-id=${String(nodeId).replace(/:/g, '-')}`;
}

function renderOverviewTab() {
  const d = state.dash;
  if (!d) return '';
  const bm = activeBookmark();
  const h = d.lastHealth;
  const statusMap = {
    enabled: { label: '已启用', cls: 'badge-ok', card: 'ok' },
    disabled: { label: '已暂停', cls: 'badge-warn', card: 'warn' },
    missing: { label: '未配置', cls: 'badge-err', card: 'err' },
  };
  const sm = statusMap[d.status] || statusMap.missing;

  return `
    ${d.parseError ? `<div class="banner banner-err">${esc(d.parseError)}</div>` : ''}

    <div class="stats-grid">
      <div class="stat-card ${sm.card}">
        <div class="stat-val">${sm.label}</div>
        <div class="stat-lbl">桥接状态</div>
      </div>
      <div class="stat-card ${d.hasToken ? 'ok' : 'err'}">
        <div class="stat-val">${d.hasToken ? '已就绪' : '待配置'}</div>
        <div class="stat-lbl">Token 状态</div>
      </div>
      <div class="stat-card">
        <div class="stat-val">${d.packageInfo?.version ? `v${esc(d.packageInfo.version)}` : '未检测'}</div>
        <div class="stat-lbl">Framelink 版本</div>
      </div>
      <div class="stat-card">
        <div class="stat-val">${d.cachedTools?.length || 0}</div>
        <div class="stat-lbl">缓存工具</div>
      </div>
    </div>

    <div class="card card-pad">
      <div class="row-between" style="margin-bottom:8px">
        <strong style="font-size:13px">Figma 桥接摘要</strong>
        <button class="btn btn-primary btn-sm" data-action="health-check" ${state.healthChecking ? 'disabled' : ''}>
          ${state.healthChecking ? '检测中...' : '⚡ 全面联调检测'}
        </button>
      </div>
      <div class="kv-list">
        <div class="kv-item"><span class="kv-key">Token</span><span class="kv-val">${d.tokenMasked ? esc(d.tokenMasked) : '未设置'}${d.tokenMeta?.daysUntilExpiry !== null ? ` <span class="hint">（约 ${d.tokenMeta.daysUntilExpiry} 天后到期）</span>` : ''}</span></div>
        <div class="kv-item"><span class="kv-key">输出格式</span><span class="kv-val">${esc(d.config?.format || 'tree')}</span></div>
        <div class="kv-item"><span class="kv-key">入口状态</span><span class="kv-val">${d.packageInfo?.binExists ? `<span class="badge badge-ok">存在 (${d.packageInfo.binSize} B)</span>` : `<span class="badge badge-err">文件不存在</span>`}</span></div>
        ${bm ? `<div class="kv-item"><span class="kv-key">默认设计稿</span><span class="kv-val">${esc(bm.name)} <span class="hint">(${esc(bm.fileKey)})</span></span></div>` : ''}
      </div>
      ${bm ? `
        <div class="row" style="margin-top:10px">
          <button class="btn btn-sm" data-action="goto-browser-load" data-key="${esc(bm.fileKey)}">📂 浏览此设计稿画板</button>
          <button class="btn btn-sm" data-action="open-url" data-url="${esc(bm.url)}">↗ 在浏览器打开</button>
        </div>
      ` : ''}
    </div>

    ${h ? `
      <div class="card card-pad">
        <div class="row-between" style="margin-bottom:8px">
          <strong style="font-size:13px">最近联调结果</strong>
          <span class="hint">${formatTime(h.checkedAt)}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:7px">
          <div class="banner ${h.api?.ok ? 'banner-ok' : 'banner-err'}">
            <strong>1. Figma REST API</strong>：
            ${h.api?.ok
              ? (h.api.mode === 'me'
                ? `Token 认证正常（${h.api.latencyMs}ms · 账号: ${esc(h.api.handle || '已认证')}）`
                : `连通正常（${h.api.latencyMs}ms · ${esc(h.api.fileName)} · role: ${esc(h.api.role)} · ${h.api.pages?.length || 0} 个页面）`)
              : `连接失败（${h.api?.latencyMs || 0}ms）：${esc(h.api?.error || '未知错误')}`
            }
          </div>
          <div class="banner ${h.stdio?.ok ? 'banner-ok' : 'banner-err'}">
            <strong>2. 本地 figma-developer-mcp 握手</strong>：
            ${h.stdio?.ok
              ? `正常（${h.stdio.latencyMs}ms · ${esc(h.stdio.serverInfo?.name || '')} v${esc(h.stdio.serverInfo?.version || '')} · ${h.stdio.tools?.length || 0} 个工具）`
              : `失败：${esc(h.stdio?.error || '未知错误')}`
            }
          </div>
        </div>
      </div>
    ` : ''}

    <div class="card card-pad">
      <div class="section-title">Figma MCP 可用工具（${d.cachedTools?.length || 0}）</div>
      ${(!d.cachedTools || d.cachedTools.length === 0)
        ? `<div class="hint">尚未在 Antigravity 缓存工具 Schema，请在「… → MCP Servers」刷新后重试。</div>`
        : `<div style="display:flex;flex-direction:column;gap:6px">
            ${d.cachedTools.map((t) => `
              <details class="tool-item">
                <summary>
                  <span>${esc(t.name)}</span>
                  <span class="hint" style="font-family:var(--font-family)">展开参数</span>
                </summary>
                ${t.description ? `<div class="hint" style="margin-top:4px;color:var(--text-secondary)">${esc(t.description)}</div>` : ''}
                ${t.parameters ? `<pre class="tool-schema">${esc(JSON.stringify(t.parameters, null, 2))}</pre>` : ''}
              </details>
            `).join('')}
          </div>`
      }
    </div>
  `;
}

function renderBrowserTab() {
  const bms = state.dash?.bookmarks || [];
  const struct = state.structure;
  const activePage = struct?.pages?.find((p) => p.id === state.activePageId) || struct?.pages?.[0] || null;
  const q = state.frameSearch.trim().toLowerCase();
  const frames = (activePage?.frames || []).filter((f) => {
    if (!q) return true;
    return f.name.toLowerCase().includes(q) || f.id.toLowerCase().includes(q) || f.type.toLowerCase().includes(q);
  });

  const canMsg = Boolean(state.hostCaps?.message);
  const canCtx = Boolean(state.hostCaps?.updateModelContext);

  return `
    <div class="card card-pad">
      <div class="section-title">粘贴 Figma 设计稿链接 / File Key</div>
      <div class="row-nowrap">
        <input class="input mono" id="figma-url-input" placeholder="https://www.figma.com/design/..." value="${esc(state.urlInput)}" />
        <button class="btn btn-primary" data-action="parse-url" ${state.structureLoading ? 'disabled' : ''}>解析并加载</button>
      </div>
      ${bms.length ? `
        <div class="pills" style="margin-top:9px">
          ${bms.map((b) => `
            <button class="pill ${struct?.fileKey === b.fileKey || (!struct && state.dash?.activeFileKey === b.fileKey) ? 'active' : ''}"
                    data-action="select-bookmark" data-key="${esc(b.fileKey)}">
              <span>${esc(b.name)}</span>
              ${bms.length > 0 ? `<span data-action="del-bookmark" data-key="${esc(b.fileKey)}" style="opacity:.6;padding-left:2px">×</span>` : ''}
            </button>
          `).join('')}
        </div>
      ` : ''}
    </div>

    ${state.structureError ? `<div class="banner banner-err">${esc(state.structureError)}</div>` : ''}

    ${state.structureLoading ? `<div class="empty">正在从 Figma API 拉取页面与画板列表...</div>` : ''}

    ${!state.structureLoading && !struct ? `
      <div class="empty">
        <div>点击上方设计稿标签或粘贴 Figma 链接即可浏览页面与画板</div>
        ${activeBookmark() ? `<button class="btn btn-primary btn-sm" style="margin-top:10px" data-action="select-bookmark" data-key="${esc(activeBookmark().fileKey)}">加载「${esc(activeBookmark().name)}」</button>` : ''}
      </div>
    ` : ''}

    ${!state.structureLoading && struct ? `
      <div class="card card-pad">
        <div class="row-between" style="margin-bottom:8px">
          <div>
            <strong style="font-size:13px">${esc(struct.fileName)}</strong>
            <div class="hint">${esc(struct.fileKey)} · 更新于 ${formatTime(struct.lastModified)}</div>
          </div>
          <button class="btn btn-sm" data-action="select-bookmark" data-key="${esc(struct.fileKey)}">↻ 刷新结构</button>
        </div>

        <div class="pills" style="margin-bottom:8px">
          ${struct.pages.map((p) => `
            <button class="pill ${activePage?.id === p.id ? 'active' : ''}" data-action="set-page" data-pid="${esc(p.id)}">
              ${esc(p.name)} <span style="opacity:.7">(${p.frames.length})</span>
            </button>
          `).join('')}
        </div>

        <input class="input" id="frame-search-input" placeholder="过滤当前页面画板名称 / Node ID..." value="${esc(state.frameSearch)}" style="margin-bottom:8px" />

        ${activePage?.truncated ? `<div class="banner banner-warn" style="margin-bottom:8px">当前页面画板较多，仅展示前 80 个顶层画板。</div>` : ''}

        ${frames.length === 0
          ? `<div class="hint" style="padding:12px 0;text-align:center">当前页面下暂无匹配的顶层画板</div>`
          : `<div style="display:flex;flex-direction:column;gap:8px">
              ${frames.map((f) => {
                const pk = `${struct.fileKey}:${f.id}`;
                const pv = state.previews[pk];
                const isPl = state.previewLoading.has(pk);
                return `
                  <div class="frame-card">
                    <div class="row-between">
                      <div style="min-width:0">
                        <strong style="font-size:12.5px;word-break:break-word">${esc(f.name)}</strong>
                        <div class="hint mono">${esc(f.id)} · ${esc(f.type)}${f.width && f.height ? ` · ${f.width}×${f.height}` : ''}</div>
                      </div>
                      <span class="badge">${f.childCount} 子节点</span>
                    </div>

                    ${pv?.dataUrl ? `<div class="frame-preview-box"><img src="${pv.dataUrl}" alt="${esc(f.name)}" /></div>` : ''}
                    ${pv?.previewError ? `<div class="banner banner-warn">${esc(pv.previewError)}</div>` : ''}

                    <div class="row">
                      <button class="btn btn-sm" data-action="preview-node" data-key="${esc(struct.fileKey)}" data-nid="${esc(f.id)}" ${isPl ? 'disabled' : ''}>
                        ${isPl ? '渲染中...' : (pv?.dataUrl ? '↻ 重刷预览' : '🖼 预览缩略图')}
                      </button>
                      ${canMsg ? `
                        <button class="btn btn-sm btn-primary" data-action="send-frame" data-key="${esc(struct.fileKey)}" data-nid="${esc(f.id)}" data-name="${esc(f.name)}">
                          ✨ 让 AI 还原此画板
                        </button>
                      ` : ''}
                      ${canCtx ? `
                        <button class="btn btn-sm" data-action="attach-frame" data-key="${esc(struct.fileKey)}" data-nid="${esc(f.id)}" data-name="${esc(f.name)}">
                          📎 挂载上下文
                        </button>
                      ` : ''}
                      <button class="btn btn-sm" data-action="copy" data-text="${esc(buildNodeLink(struct.fileKey, f.id))}" data-label="已复制节点链接">复制链接</button>
                      <button class="btn btn-sm" data-action="copy" data-text="${esc(f.id)}" data-label="已复制 Node ID">复制 ID</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>`
        }
      </div>
    ` : ''}
  `;
}

function renderConfigTab() {
  const d = state.dash;
  if (!d) return '';
  const backups = d.backups || [];

  return `
    <div class="card card-pad">
      <div class="row-between" style="margin-bottom:8px">
        <div>
          <strong style="font-size:13px">Figma MCP 启停控制</strong>
          <div class="hint">暂停时不会删除配置或 Token，可随时一键恢复</div>
        </div>
        <button class="btn btn-sm ${d.status === 'enabled' ? 'btn-danger' : 'btn-primary'}"
                data-action="toggle-figma" data-enable="${d.status === 'enabled' ? '0' : '1'}"
                ${d.status === 'missing' ? 'disabled' : ''}>
          ${d.status === 'enabled' ? '⏸ 暂停桥接' : d.status === 'disabled' ? '▶ 恢复启用' : '尚未配置'}
        </button>
      </div>
    </div>

    <div class="card card-pad">
      <div class="row-between" style="margin-bottom:8px">
        <strong style="font-size:13px">figma-developer-mcp 参数配置</strong>
        <button class="btn btn-sm" data-action="open-url" data-url="${FIGMA_TOKENS_URL}">↗ 去 Figma 管理 Token</button>
      </div>

      ${state.cfgError ? `<div class="banner banner-err" style="margin-bottom:8px">${esc(state.cfgError)}</div>` : ''}

      <div class="field">
        <div class="row-between">
          <label>Personal Access Token (FIGMA_API_KEY)</label>
          <div class="row">
            ${d.hasToken ? `<button class="btn btn-sm" data-action="toggle-token-reveal">${state.cfgReveal ? '🙈 恢复脱敏' : '👁 显示明文'}</button>` : ''}
            <button class="btn btn-sm" data-action="test-token" ${state.cfgTesting ? 'disabled' : ''}>${state.cfgTesting ? '测试中...' : '测试 Token'}</button>
          </div>
        </div>
        <input class="input mono" id="cfg-token" type="${state.cfgReveal ? 'text' : 'password'}"
               placeholder="${state.cfgKeepToken ? `当前已保存 ${esc(d.tokenMasked)}（留空保持不变）` : 'figd_...'}"
               value="${esc(state.cfgTokenInput)}" />
        ${state.cfgTestResult ? `
          <div class="banner ${state.cfgTestResult.ok ? 'banner-ok' : 'banner-err'}">
            ${state.cfgTestResult.ok
              ? (state.cfgTestResult.mode === 'me'
                ? `Token 有效（${state.cfgTestResult.latencyMs}ms · 账号: ${esc(state.cfgTestResult.handle || '已认证')}）`
                : `Token 有效（${state.cfgTestResult.latencyMs}ms · 可读取「${esc(state.cfgTestResult.fileName)}」）`)
              : `验证失败：${esc(state.cfgTestResult.error)}`
            }
          </div>
        ` : ''}
      </div>

      <div class="row-nowrap" style="gap:8px;margin-bottom:10px">
        <div class="field" style="flex:1;margin:0">
          <label>输出格式 (--format)</label>
          <select class="select" id="cfg-format">
            <option value="tree" ${state.cfgFormat === 'tree' ? 'selected' : ''}>tree（紧凑推荐）</option>
            <option value="yaml" ${state.cfgFormat === 'yaml' ? 'selected' : ''}>yaml</option>
            <option value="json" ${state.cfgFormat === 'json' ? 'selected' : ''}>json</option>
          </select>
        </div>
        <div class="field" style="flex:1;margin:0">
          <label>Token 有效期备忘（天）</label>
          <input class="input" id="cfg-expires" type="number" min="1" max="365" value="${esc(state.cfgExpiresDays)}" />
        </div>
      </div>

      <div class="field">
        <label>图片保存目录 (--image-dir，可选)</label>
        <input class="input mono" id="cfg-image-dir" placeholder="例如：/path/to/your-project/src/assets 或 D:\\project\\src\\assets" value="${esc(state.cfgImageDir)}" />
      </div>

      <div class="field">
        <label>HTTP 代理 (--proxy，可选，直连填 none)</label>
        <input class="input mono" id="cfg-proxy" placeholder="留空默认 / http://127.0.0.1:7890" value="${esc(state.cfgProxy)}" />
      </div>

      <div class="field">
        <label>本地入口路径 (dist/bin.js)</label>
        <input class="input mono" id="cfg-bin-path" placeholder="例如：/path/to/figma-mcp/node_modules/figma-developer-mcp/dist/bin.js" value="${esc(state.cfgBinPath)}" />
      </div>

      <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px">
        <label class="check-row"><input type="checkbox" id="cfg-no-telemetry" ${state.cfgNoTelemetry ? 'checked' : ''} /> 关闭遥测上报（--no-telemetry）</label>
        <label class="check-row"><input type="checkbox" id="cfg-skip-images" ${state.cfgSkipImageDownloads ? 'checked' : ''} /> 禁用图片下载工具（--skip-image-downloads）</label>
      </div>

      <div class="row" style="justify-content:flex-end">
        <button class="btn btn-primary" data-action="save-config" ${state.busy ? 'disabled' : ''}>
          ${state.busy ? '保存中...' : '保存并自动备份'}
        </button>
      </div>
    </div>

    <div class="card">
      <div style="padding:10px 12px;border-bottom:1px solid var(--border-secondary)">
        <strong style="font-size:12.5px">配置历史备份（${backups.length}）</strong>
      </div>
      ${backups.length === 0
        ? `<div class="hint" style="padding:14px;text-align:center">暂无备份（修改或启停时会自动备份）</div>`
        : backups.map((b) => `
          <div class="backup-row">
            <div>
              <div class="mono" style="font-size:11.5px;font-weight:600">${esc(b.filename)}</div>
              <div class="hint">${formatTime(b.createdAt)} · ${b.size} B</div>
            </div>
            <button class="btn btn-sm" data-action="ask-restore" data-file="${esc(b.filename)}">恢复</button>
          </div>
        `).join('')
      }
    </div>
  `;
}

function renderDiagTab() {
  const d = state.dash;
  if (!d) return '';
  const canMsg = Boolean(state.hostCaps?.message);
  const paths = [
    ['全局 mcp_config.json', d.paths.globalMcpPath],
    ['Figma MCP 安装目录', d.paths.installDir],
    ['Figma MCP 入口文件', d.paths.binPath],
    ['工具 Schema 缓存目录', d.paths.mcpCacheDir],
    ['面板备份目录', d.paths.backupsDir],
  ];

  return `
    <div class="card card-pad">
      <div class="row-between" style="margin-bottom:8px">
        <strong style="font-size:13px">关键路径与重载</strong>
        <div class="row">
          <button class="btn btn-sm" data-action="reload-mcp">↻ 重载 Figma MCP</button>
          ${canMsg ? `<button class="btn btn-sm btn-primary" data-action="send-diag">发送诊断摘要</button>` : ''}
        </div>
      </div>
      ${paths.map(([lbl, p]) => `
        <div class="path-row">
          <div style="flex:1;min-width:0">
            <div style="font-weight:600;font-size:11.5px">${lbl}</div>
            <div class="hint mono" style="word-break:break-all">${esc(p || '未检测到')}</div>
          </div>
          ${p ? `
            <div class="row">
              <button class="btn btn-sm" data-action="open-file" data-path="${esc(p)}">打开</button>
              <button class="btn btn-sm" data-action="copy" data-text="${esc(p)}">复制</button>
            </div>
          ` : ''}
        </div>
      `).join('')}
    </div>

    <div class="card card-pad">
      <div class="section-title">常见问题速查</div>
      <div class="kv-list" style="gap:8px">
        <div class="hint">• <strong>改完 Token/参数不生效？</strong>点击右上角「重载 Figma MCP」或在 Antigravity「… → MCP Servers」刷新。</div>
        <div class="hint">• <strong>API 提示 Invalid token / 403？</strong>检查 Token 是否过期（默认 90 天）以及是否勾选 <code>file_content:read</code>。</div>
        <div class="hint">• <strong>如何精准还原某个页面？</strong>在「设计稿浏览器」选中具体画板后点击「让 AI 还原此画板」。</div>
      </div>
    </div>
  `;
}

function render() {
  const body = !state.dash
    ? `<div class="empty">正在连接 Figma 桥接面板...</div>`
    : state.tab === 'overview'
      ? renderOverviewTab()
      : state.tab === 'browser'
        ? renderBrowserTab()
        : state.tab === 'config'
          ? renderConfigTab()
          : renderDiagTab();

  rootEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-row">
        <div class="brand">
          <span class="brand-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path d="M6 4 H12 V9 H6 A2.5 2.5 0 0 1 6 4 Z" fill="#F24E1E"/>
              <path d="M12 4 H15 A2.5 2.5 0 0 1 15 9 H12 V4 Z" fill="#FF7262"/>
              <path d="M6 9 H12 V14 H6 A2.5 2.5 0 0 1 6 9 Z" fill="#A259FF"/>
              <circle cx="14.5" cy="11.5" r="2.5" fill="#1ABCFE"/>
              <path d="M6 14 H12 V16.5 A2.5 2.5 0 1 1 6 16.5 V14 Z" fill="#0ACF83"/>
              <circle cx="19" cy="18" r="2" fill="#38BDF8"/>
            </svg>
          </span>
          <h1>Figma 桥接面板</h1>
        </div>
        <div class="top-actions">
          <button class="btn btn-sm" data-action="reload-mcp">↻ 重载</button>
          <button class="btn btn-sm" data-action="refresh" ${state.busy ? 'disabled' : ''}>刷新</button>
        </div>
      </div>
      <nav class="tabs">
        ${[
          ['overview', '总览与状态'],
          ['browser', '设计稿浏览器'],
          ['config', 'Figma 配置'],
          ['diag', '诊断与路径'],
        ].map(([k, lbl]) => `<button class="tab-btn ${state.tab === k ? 'active' : ''}" data-action="set-tab" data-tab="${k}">${lbl}</button>`).join('')}
      </nav>
    </header>
    <main class="content">${body}</main>

    ${state.confirmModal ? `
      <div class="modal-mask">
        <div class="modal">
          <h3>${esc(state.confirmModal.title)}</h3>
          <p>${esc(state.confirmModal.body)}</p>
          <div class="modal-actions">
            <button class="btn btn-sm" data-action="cancel-modal">取消</button>
            <button class="btn btn-sm btn-primary" data-action="confirm-modal">确认</button>
          </div>
        </div>
      </div>
    ` : ''}

    ${state.toast ? `<div class="toast ${state.toast.isError ? 'err' : ''}">${esc(state.toast.msg)}</div>` : ''}
  `;
}

rootEl.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.id === 'figma-url-input') { state.urlInput = el.value; return; }
  if (el.id === 'frame-search-input') {
    state.frameSearch = el.value;
    const caret = el.selectionStart;
    render();
    const next = document.getElementById('frame-search-input');
    if (next) { next.focus(); next.setSelectionRange(caret, caret); }
    return;
  }
  if (el.id === 'cfg-token') {
    state.cfgTokenInput = el.value;
    if (el.value.trim().length > 0) state.cfgKeepToken = false;
    return;
  }
  if (el.id === 'cfg-image-dir') { state.cfgImageDir = el.value; return; }
  if (el.id === 'cfg-proxy') { state.cfgProxy = el.value; return; }
  if (el.id === 'cfg-bin-path') { state.cfgBinPath = el.value; return; }
  if (el.id === 'cfg-expires') { state.cfgExpiresDays = Number(el.value || 90); return; }
});

rootEl.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.id === 'cfg-format') state.cfgFormat = el.value;
  if (el.id === 'cfg-no-telemetry') state.cfgNoTelemetry = el.checked;
  if (el.id === 'cfg-skip-images') state.cfgSkipImageDownloads = el.checked;
});

rootEl.addEventListener('click', async (ev) => {
  const delBm = ev.target.closest('[data-action="del-bookmark"]');
  if (delBm) {
    ev.stopPropagation();
    try {
      const res = await callTool('app_delete_bookmark', { fileKey: delBm.dataset.key });
      if (state.dash && res?.structuredContent) {
        state.dash.bookmarks = res.structuredContent.bookmarks;
        state.dash.activeFileKey = res.structuredContent.activeFileKey;
      }
      showToast('已移除书签');
    } catch (err) {
      showToast(err.message, true);
    }
    render();
    return;
  }

  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  const act = btn.dataset.action;

  if (act === 'set-tab') {
    state.tab = btn.dataset.tab;
    render();
    if (state.tab === 'config' && !state.cfgLoaded) await loadConfigForm(false);
    return;
  }
  if (act === 'refresh') { await refreshDashboard(); return; }
  if (act === 'health-check') { await runHealthCheck(); return; }
  if (act === 'reload-mcp') {
    try {
      const res = await callTool('app_refresh_mcp', {});
      showToast(res?.structuredContent?.message || '已发送重载请求', !res?.structuredContent?.ok);
    } catch (err) {
      showToast(err.message, true);
    }
    return;
  }
  if (act === 'copy') { await copyText(btn.dataset.text || '', btn.dataset.label || '已复制'); return; }
  if (act === 'open-file') { await openFileInHost(btn.dataset.path || ''); return; }
  if (act === 'open-url') {
    try {
      await app.openLink({ url: btn.dataset.url });
    } catch {
      await copyText(btn.dataset.url, '已复制链接');
    }
    return;
  }
  if (act === 'goto-browser-load') {
    state.tab = 'browser';
    render();
    await loadStructure(btn.dataset.key);
    return;
  }
  if (act === 'parse-url') {
    try {
      const res = await callTool('app_parse_and_save_bookmark', { urlOrKey: state.urlInput });
      const sc = res?.structuredContent;
      if (sc?.parsed) {
        if (state.dash) {
          state.dash.bookmarks = sc.bookmarks;
          state.dash.activeFileKey = sc.activeFileKey;
        }
        state.urlInput = '';
        await loadStructure(sc.parsed.fileKey);
      }
    } catch (err) {
      showToast(err.message, true);
    }
    return;
  }
  if (act === 'select-bookmark') { await loadStructure(btn.dataset.key); return; }
  if (act === 'set-page') { state.activePageId = btn.dataset.pid; render(); return; }
  if (act === 'preview-node') { await previewNode(btn.dataset.key, btn.dataset.nid); return; }
  if (act === 'send-frame') {
    const { key, nid, name } = btn.dataset;
    try {
      await app.sendMessage({
        role: 'user',
        content: [{
          type: 'text',
          text: `请通过 Figma MCP（get_figma_data）读取设计稿 \`${key}\` 的画板「${name}」（nodeId: \`${nid}\`），分析布局与样式并协助还原前端代码。\n链接：${buildNodeLink(key, nid)}`,
        }],
      });
      showToast(`已将画板「${name}」发送至对话`);
    } catch (err) {
      showToast(`发送失败: ${err.message}`, true);
    }
    return;
  }
  if (act === 'attach-frame') {
    const { key, nid, name } = btn.dataset;
    try {
      await app.updateModelContext({
        content: [{
          type: 'text',
          text: `Figma 设计稿 fileKey=${key}, nodeId=${nid}, 画板名称="${name}", 链接=${buildNodeLink(key, nid)}`,
          _meta: { 'com.google.antigravity/ui': { label: `Figma: ${name} (${nid})` } },
        }],
      });
      showToast(`已挂载上下文：${name}`);
    } catch (err) {
      showToast(`挂载失败: ${err.message}`, true);
    }
    return;
  }
  if (act === 'toggle-token-reveal') { await loadConfigForm(!state.cfgReveal); return; }
  if (act === 'test-token') {
    state.cfgTesting = true;
    state.cfgTestResult = null;
    render();
    try {
      const bm = activeBookmark();
      const candidate = state.cfgKeepToken ? KEEP_SENTINEL : state.cfgTokenInput;
      const res = await callTool('app_test_token', { token: candidate, fileKey: bm?.fileKey || '' });
      state.cfgTestResult = res?.structuredContent?.api || null;
    } catch (err) {
      state.cfgTestResult = { ok: false, error: err.message };
    } finally {
      state.cfgTesting = false;
      render();
    }
    return;
  }
  if (act === 'save-config') {
    state.cfgError = '';
    state.busy = true;
    render();
    try {
      const res = await callTool('app_save_config', {
        binPath: state.cfgBinPath,
        token: state.cfgKeepToken ? KEEP_SENTINEL : state.cfgTokenInput,
        keepToken: state.cfgKeepToken,
        format: state.cfgFormat,
        imageDir: state.cfgImageDir,
        proxy: state.cfgProxy,
        noTelemetry: state.cfgNoTelemetry,
        skipImageDownloads: state.cfgSkipImageDownloads,
        tokenExpiresDays: state.cfgExpiresDays,
      });
      if (res?.structuredContent) state.dash = res.structuredContent;
      await loadConfigForm(false);
      showToast('已保存 Figma MCP 配置（已自动备份）');
    } catch (err) {
      state.cfgError = err.message;
    } finally {
      state.busy = false;
      render();
    }
    return;
  }
  if (act === 'toggle-figma') {
    const enable = btn.dataset.enable === '1';
    try {
      const res = await callTool('app_toggle_figma_mcp', { enable });
      if (res?.structuredContent) state.dash = res.structuredContent;
      showToast(enable ? '已恢复启用 Figma MCP' : '已暂停 Figma MCP（密钥已保留）');
    } catch (err) {
      showToast(err.message, true);
    }
    render();
    return;
  }
  if (act === 'ask-restore') {
    const file = btn.dataset.file;
    state.confirmModal = {
      title: '恢复配置备份',
      body: `确定使用 ${file} 恢复 mcp_config.json 吗？（恢复前会自动再备份一次当前文件）`,
      run: async () => {
        const res = await callTool('app_restore_backup', { filename: file });
        if (res?.structuredContent) state.dash = res.structuredContent;
        await loadConfigForm(false);
        showToast(`已恢复备份 ${file}`);
      },
    };
    render();
    return;
  }
  if (act === 'cancel-modal') { state.confirmModal = null; render(); return; }
  if (act === 'confirm-modal') {
    const modal = state.confirmModal;
    state.confirmModal = null;
    render();
    if (modal?.run) {
      try { await modal.run(); } catch (err) { showToast(err.message, true); }
      render();
    }
    return;
  }
  if (act === 'send-diag') {
    const d = state.dash;
    const h = d?.lastHealth;
    const txt = [
      'Figma MCP 桥接诊断摘要（已脱敏）：',
      `- 状态: ${d?.status} | 版本: v${d?.packageInfo?.version || '未知'} | Token: ${d?.tokenMasked || '未配置'}`,
      `- 输出格式: ${d?.config?.format} | 缓存工具: ${d?.cachedTools?.length || 0}`,
      h ? `- API 检测: ${h.api?.ok ? `OK (${h.api.latencyMs}ms)` : `FAIL (${h.api?.error})`}` : '- API 检测: 未运行',
      h ? `- Stdio 握手: ${h.stdio?.ok ? `OK (${h.stdio.latencyMs}ms)` : `FAIL (${h.stdio?.error})`}` : '- Stdio 握手: 未运行',
    ].join('\n');
    try {
      await app.sendMessage({ role: 'user', content: [{ type: 'text', text: txt }] });
      showToast('已发送脱敏诊断摘要');
    } catch (err) {
      showToast(`发送失败: ${err.message}`, true);
    }
  }
});

app.ontoolinput = ({ arguments: args }) => {
  if (args?.tab) state.tab = args.tab;
  render();
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    state.dash = result.structuredContent;
    if (result.structuredContent.initialTab) state.tab = result.structuredContent.initialTab;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot() {
  render();
  try {
    await app.connect();
    state.hostCaps = app.getHostCapabilities() || {};
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    if (!state.dash) await refreshDashboard();
    else render();
  } catch (err) {
    rootEl.innerHTML = `<div class="content"><div class="banner banner-err">面板连接失败：${esc(err?.message || String(err))}</div></div>`;
  }
}

boot();
