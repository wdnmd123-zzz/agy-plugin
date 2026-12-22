import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const rootEl = document.getElementById('root');
const app = new App({ name: 'agy-account-hub', version: '1.0.0' }, {});

const uiState = {
  dashboard: null,
  busy: false,
  toast: '',
  editingSlotId: null,
  editDraft: { label: '', accountHint: '', note: '' },
  confirmSwitchSlotId: null,
  noBrowser: false,
  pollTimer: null,
  tickTimer: null,
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '未知';
  if (ms <= 0) return '预计已重置';
  const totalMin = Math.floor(ms / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}天${hours}小时`;
  if (hours > 0) return `${hours}小时${mins}分`;
  return `${Math.max(1, mins)}分钟`;
}

function formatRelativeAge(isoStr) {
  if (!isoStr) return '暂无采集时间';
  const ts = Date.parse(isoStr);
  if (!Number.isFinite(ts)) return isoStr;
  const diffMs = Math.max(0, Date.now() - ts);
  if (diffMs < 60000) return '刚刚采集';
  const totalMin = Math.floor(diffMs / 60000);
  if (totalMin < 60) return `${totalMin} 分钟前采集`;
  const hours = Math.floor(totalMin / 60);
  if (hours < 24) return `${hours} 小时前采集`;
  const days = Math.floor(hours / 24);
  return `${days} 天前采集`;
}

function formatAbsoluteTime(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function showToast(msg) {
  uiState.toast = msg;
  render();
  setTimeout(() => {
    if (uiState.toast === msg) {
      uiState.toast = '';
      render();
    }
  }, 3000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('已复制到剪贴板');
  } catch {
    showToast('复制失败，请手动选中复制');
  }
}

async function callServerTool(name, args = {}) {
  const result = await app.callServerTool({ name, arguments: args });
  if (result?.structuredContent) {
    uiState.dashboard = result.structuredContent;
    syncPolling();
  }
  return result;
}

function syncPolling() {
  const st = uiState.dashboard?.switchState?.status;
  const isActive = st === 'logging_out' || st === 'awaiting_login' || st === 'refreshing_usage';
  if (isActive && !uiState.pollTimer) {
    uiState.pollTimer = setInterval(async () => {
      try {
        await callServerTool('poll_switch_status', {});
        if (uiState.editingSlotId === null && uiState.confirmSwitchSlotId === null) {
          render();
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2500);
  } else if (!isActive && uiState.pollTimer) {
    clearInterval(uiState.pollTimer);
    uiState.pollTimer = null;
  }
}

function startTickTimer() {
  if (uiState.tickTimer) return;
  uiState.tickTimer = setInterval(() => {
    if (uiState.dashboard && uiState.editingSlotId === null && uiState.confirmSwitchSlotId === null) {
      render();
    }
  }, 15000);
}

function renderCliBanner(d) {
  if (d.cli?.installed) return '';
  const psCmd = d.installHint?.windowsPowershell || 'irm https://antigravity.google/cli/install.ps1 | iex';
  return `
    <div class="banner banner-warning">
      <div class="banner-row">
        <strong>未检测到官方 Antigravity CLI（需 v1.5.22+）</strong>
        <button data-action="detect-cli" ${uiState.busy ? 'disabled' : ''}>重新检测 CLI</button>
      </div>
      <div>插件仅通过官方 <code>agy</code> CLI 读取实时配额并执行官方 OAuth 切换。请在 Windows PowerShell 中运行以下命令安装：</div>
      <div class="code-row">
        <code>${escapeHtml(psCmd)}</code>
        <button data-action="copy" data-text="${escapeHtml(psCmd)}">复制命令</button>
      </div>
    </div>
  `;
}

function renderSwitchBanner(d) {
  const sw = d.switchState;
  if (!sw || sw.status === 'idle') return '';

  const clsMap = {
    logging_out: 'banner-info',
    awaiting_login: 'banner-info',
    refreshing_usage: 'banner-info',
    completed: 'banner-success',
    failed: 'banner-danger',
    cancelled: 'banner-warning',
  };
  const labelMap = {
    logging_out: '正在登出',
    awaiting_login: '等待浏览器登录',
    refreshing_usage: '刷新新账号配额',
    completed: '切换完成',
    failed: '切换失败',
    cancelled: '已取消',
  };
  const busyNow = ['logging_out', 'awaiting_login', 'refreshing_usage'].includes(sw.status);
  const authUrl = sw.authUrl;

  return `
    <div class="banner ${clsMap[sw.status] || 'banner-info'}">
      <div class="banner-row">
        <strong>${escapeHtml(labelMap[sw.status] || sw.status)}</strong>
        <div class="card-actions">
          ${busyNow ? `<button class="btn-danger" data-action="cancel-switch">取消切换</button>` : ''}
          ${!busyNow && sw.status === 'completed' ? `<button class="btn-primary" data-action="refresh">刷新当前用量</button>` : ''}
          ${!busyNow ? `<button data-action="dismiss-switch">关闭提示</button>` : ''}
        </div>
      </div>
      ${sw.message ? `<div>${escapeHtml(sw.message)}</div>` : ''}
      ${sw.error ? `<div>${escapeHtml(sw.error)}</div>` : ''}
      ${
        authUrl
          ? `<div class="code-row">
              <code>${escapeHtml(authUrl)}</code>
              <button data-action="open-link" data-url="${escapeHtml(authUrl)}">打开官方登录页</button>
              <button data-action="copy" data-text="${escapeHtml(authUrl)}">复制链接</button>
            </div>`
          : ''
      }
    </div>
  `;
}

function renderBucket(bucket) {
  const nowMs = Date.now();
  const pct = typeof bucket.remainingPercent === 'number' ? bucket.remainingPercent : null;
  const resetMs = bucket.resetTime ? Date.parse(bucket.resetTime) : NaN;
  const hasReset = Number.isFinite(resetMs);
  const resetInMs = hasReset ? resetMs - nowMs : null;
  const likelyReset = hasReset && resetInMs <= 0;

  let fillClass = 'fill-muted';
  if (pct !== null) {
    if (pct >= 50) fillClass = 'fill-high';
    else if (pct >= 20) fillClass = 'fill-mid';
    else fillClass = 'fill-low';
  }
  const barWidth = pct !== null ? pct : likelyReset ? 100 : 0;

  const valText =
    pct !== null
      ? `剩余 ${pct}%`
      : bucket.remainingCount !== null && bucket.limitCount !== null
        ? `${bucket.remainingCount} / ${bucket.limitCount}`
        : bucket.status === 'disabled'
          ? '不可用'
          : '未知';

  const resetText = hasReset
    ? likelyReset
      ? '预计已重置（请切换后刷新确认）'
      : `约 ${formatDuration(resetInMs)} 后重置（${formatAbsoluteTime(bucket.resetTime)}）`
    : '无重置时间';

  return `
    <div class="bucket">
      <div class="bucket-meta">
        <span class="bucket-label">
          ${escapeHtml(bucket.label)}
          ${likelyReset ? `<span class="badge badge-success">预计已重置</span>` : ''}
        </span>
        <span class="bucket-val">${escapeHtml(valText)}</span>
      </div>
      <div class="progress">
        <div class="progress-fill ${likelyReset ? 'fill-high' : fillClass}" style="width: ${barWidth}%"></div>
      </div>
      <div class="reset-line">
        <span>${escapeHtml(resetText)}</span>
        ${bucket.status && bucket.status !== 'active' ? `<span>${escapeHtml(bucket.status)}</span>` : ''}
      </div>
    </div>
  `;
}

function renderSlotBody(slot) {
  if (!slot.snapshot) {
    return `<div class="empty-state">${
      slot.isActive
        ? '暂无用量数据。安装并登录官方 agy CLI 后点击「刷新实时用量」。'
        : '暂无该账号的历史快照。切换到该账号并刷新一次后，这里将保留元数据并自动计算重置倒计时。'
    }</div>`;
  }

  const snap = slot.snapshot;
  const groups = Array.isArray(snap.groups) ? snap.groups : [];
  if (groups.length > 0) {
    return `
      <div class="group-list">
        ${groups
          .map(
            (g) => `
          <div class="group-box">
            <div class="group-name">${escapeHtml(g.name)}</div>
            ${(Array.isArray(g.buckets) ? g.buckets : []).map(renderBucket).join('')}
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  return `
    <div class="summary-box">${
      snap.planLabel ? `套餐：${escapeHtml(snap.planLabel)}\n` : ''
    }${escapeHtml(snap.summaryText || '无详细配额信息')}</div>
  `;
}

function renderCard(slot, d) {
  const isEditing = uiState.editingSlotId === slot.id;
  const isConfirming = uiState.confirmSwitchSlotId === slot.id;
  const swBusy = ['logging_out', 'awaiting_login', 'refreshing_usage'].includes(d.switchState?.status);
  const badgeHtml = slot.isActive
    ? `<span class="badge badge-info">当前活跃 · 实时</span>`
    : `<span class="badge badge-neutral">上次快照</span>`;

  const editPanel = isEditing
    ? `
      <div class="edit-panel">
        <div class="field">
          <label>槽位名称</label>
          <input id="edit-label" type="text" value="${escapeHtml(uiState.editDraft.label)}" maxlength="60" placeholder="例如：个人号 / 工作号" />
        </div>
        <div class="field">
          <label>账号邮箱提示（仅用于展示）</label>
          <input id="edit-hint" type="text" value="${escapeHtml(uiState.editDraft.accountHint)}" maxlength="120" placeholder="you@example.com" />
        </div>
        <div class="field">
          <label>备注</label>
          <input id="edit-note" type="text" value="${escapeHtml(uiState.editDraft.note)}" maxlength="200" placeholder="例如：Pro 个人订阅 / Workspace" />
        </div>
        <div class="card-actions">
          <button class="btn-primary" data-action="save-edit" data-slot="${slot.id}" ${uiState.busy ? 'disabled' : ''}>保存</button>
          <button data-action="cancel-edit">取消</button>
        </div>
      </div>
    `
    : '';

  const confirmBox = isConfirming
    ? `
      <div class="confirm-box">
        <div>Antigravity 桌面端与 CLI 共享同一登录态。点击确认后将先自动保存当前账号快照，再弹出<strong>独立终端窗口</strong>执行官方 <code>agy logout</code>（桌面端会短暂变为未登录）并运行交互式 <code>agy login</code> 拉起浏览器选择 <strong>${escapeHtml(slot.label)}</strong> 完成登录。</div>
        <label class="checkbox-row">
          <input id="chk-no-browser" type="checkbox" ${uiState.noBrowser ? 'checked' : ''} />
          附加 <code>--no-browser</code>（在独立终端打印官方授权链接，并等待你在该终端粘贴授权码）
        </label>
        <div style="font-size: 11px; opacity: 0.9;">也可以直接在桌面端 Settings &gt; Account 手动登出/登录，完成后回来点击「刷新当前用量」，插件会按邮箱自动分槽并保留另一账号快照。</div>
        <div class="card-actions">
          <button class="btn-primary" data-action="confirm-switch" data-slot="${slot.id}" ${uiState.busy || swBusy ? 'disabled' : ''}>确认并打开官方切换终端</button>
          <button data-action="cancel-confirm-switch">取消</button>
        </div>
      </div>
    `
    : '';

  const currentAuthEmail = (d.auth?.accountHint || '').trim().toLowerCase();
  const emailAlreadyClaimed = Boolean(
    currentAuthEmail &&
      Array.isArray(d.slots) &&
      d.slots.some((s) => (s.accountHint || '').trim().toLowerCase() === currentAuthEmail)
  );
  const canBindCurrent = d.auth?.signedIn === true && Boolean(currentAuthEmail) && !emailAlreadyClaimed;

  return `
    <div class="card ${slot.isActive ? 'active' : ''}">
      <div class="card-header">
        <div class="card-title-wrap">
          <div class="card-title">
            <span>${escapeHtml(slot.label)}</span>
            ${badgeHtml}
          </div>
          ${slot.accountHint ? `<div class="card-sub">${escapeHtml(slot.accountHint)}</div>` : ''}
          ${slot.note ? `<div class="card-sub">${escapeHtml(slot.note)}</div>` : ''}
        </div>
        <button class="btn-ghost" data-action="start-edit" data-slot="${slot.id}" ${uiState.busy ? 'disabled' : ''}>编辑</button>
      </div>

      ${editPanel}
      ${renderSlotBody(slot)}

      <div class="card-footer">
        <div class="card-meta">
          <span>${slot.snapshot?.capturedAt ? escapeHtml(formatRelativeAge(slot.snapshot.capturedAt)) : '尚未记录快照'}</span>
          ${slot.snapshot?.capturedAt ? `<span>${escapeHtml(formatAbsoluteTime(slot.snapshot.capturedAt))}</span>` : ''}
        </div>
        ${confirmBox}
        <div class="card-actions">
          ${
            slot.isActive
              ? `
                <button class="btn-primary" data-action="refresh" data-slot="${slot.id}" ${uiState.busy || !d.cli?.installed ? 'disabled' : ''}>刷新实时用量</button>
                <button data-action="clear-snapshot" data-slot="${slot.id}" ${uiState.busy || !slot.snapshot ? 'disabled' : ''}>清除快照</button>
              `
              : `
                <button class="btn-primary" data-action="open-confirm-switch" data-slot="${slot.id}" ${uiState.busy || swBusy || !d.cli?.installed ? 'disabled' : ''}>切换至此账号（官方 OAuth）</button>
                <button data-action="clear-snapshot" data-slot="${slot.id}" ${uiState.busy || !slot.snapshot ? 'disabled' : ''}>清除快照</button>
                ${canBindCurrent ? `<button data-action="mark-active" data-slot="${slot.id}" ${uiState.busy ? 'disabled' : ''}>绑定当前登录到此槽位</button>` : ''}
              `
          }
        </div>
      </div>
    </div>
  `;
}

function render() {
  const d = uiState.dashboard;
  if (!d) {
    rootEl.innerHTML = `
      <div class="header">
        <div class="header-title">
          <h1>账号用量与切换</h1>
          <span class="badge badge-neutral">正在加载…</span>
        </div>
      </div>
    `;
    return;
  }

  const cliBadge = d.cli?.installed
    ? `<span class="badge badge-success">CLI ${escapeHtml(d.cli.version || '已安装')}</span>`
    : `<span class="badge badge-warning">CLI 未安装</span>`;

  const authBadge =
    d.auth?.signedIn === true
      ? `<span class="badge badge-info">已登录${d.auth.accountHint ? ` · ${escapeHtml(d.auth.accountHint)}` : ''}</span>`
      : d.auth?.signedIn === false
        ? `<span class="badge badge-warning">未登录</span>`
        : d.cli?.installed
          ? `<span class="badge badge-neutral">登录态未知</span>`
          : '';

  const liveErrorBanner = d.liveError
    ? `<div class="banner banner-warning"><div>${escapeHtml(d.liveError)}</div></div>`
    : '';

  rootEl.innerHTML = `
    <div class="header">
      <div class="header-title">
        <h1>账号用量与切换</h1>
        ${cliBadge}
        ${authBadge}
      </div>
      <div class="header-actions">
        <button data-action="detect-cli" ${uiState.busy ? 'disabled' : ''}>重新检测 CLI</button>
        <button class="btn-primary" data-action="refresh" ${uiState.busy || !d.cli?.installed ? 'disabled' : ''}>${uiState.busy ? '处理中…' : '刷新当前用量'}</button>
      </div>
    </div>

    ${renderCliBanner(d)}
    ${renderSwitchBanner(d)}
    ${liveErrorBanner}

    <div class="grid">
      ${(Array.isArray(d.slots) ? d.slots : []).map((slot) => renderCard(slot, d)).join('')}
    </div>

    <div class="footer">
      <span>合规声明：仅调用官方 <code>agy</code> CLI，不读取/保存任何 OAuth Token 或凭据，不支持自动 429 轮换。</span>
      ${uiState.toast ? `<span class="toast">${escapeHtml(uiState.toast)}</span>` : `<span>更新：${escapeHtml(formatAbsoluteTime(d.now))}</span>`}
    </div>
  `;
}

rootEl.addEventListener('input', (event) => {
  const target = event.target;
  if (!target || !uiState.editingSlotId) return;
  if (target.id === 'edit-label') uiState.editDraft.label = target.value;
  if (target.id === 'edit-hint') uiState.editDraft.accountHint = target.value;
  if (target.id === 'edit-note') uiState.editDraft.note = target.value;
});

rootEl.addEventListener('change', (event) => {
  const target = event.target;
  if (target && target.id === 'chk-no-browser') {
    uiState.noBrowser = Boolean(target.checked);
  }
});

rootEl.addEventListener('click', async (event) => {
  const btn = event.target.closest('button[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const slotId = btn.dataset.slot;
  const d = uiState.dashboard;

  try {
    if (action === 'copy') {
      await copyText(btn.dataset.text || '');
      return;
    }

    if (action === 'open-link') {
      const url = btn.dataset.url;
      if (url && typeof app.openLink === 'function') {
        await app.openLink({ url });
      }
      return;
    }

    if (action === 'start-edit') {
      const slot = d?.slots?.find((s) => s.id === slotId);
      if (!slot) return;
      uiState.editingSlotId = slot.id;
      uiState.editDraft = {
        label: slot.label || '',
        accountHint: slot.accountHint || '',
        note: slot.note || '',
      };
      render();
      return;
    }

    if (action === 'cancel-edit') {
      uiState.editingSlotId = null;
      render();
      return;
    }

    if (action === 'save-edit') {
      const label = document.getElementById('edit-label')?.value ?? '';
      const accountHint = document.getElementById('edit-hint')?.value ?? '';
      const note = document.getElementById('edit-note')?.value ?? '';
      uiState.busy = true;
      render();
      await callServerTool('update_account_slot', { slotId, label, accountHint, note });
      uiState.editingSlotId = null;
      uiState.busy = false;
      showToast('槽位信息已保存');
      return;
    }

    if (action === 'open-confirm-switch') {
      uiState.confirmSwitchSlotId = slotId;
      render();
      return;
    }

    if (action === 'cancel-confirm-switch') {
      uiState.confirmSwitchSlotId = null;
      render();
      return;
    }

    if (action === 'confirm-switch') {
      const noBrowser = Boolean(document.getElementById('chk-no-browser')?.checked);
      uiState.noBrowser = noBrowser;
      uiState.confirmSwitchSlotId = null;
      uiState.busy = true;
      render();
      await callServerTool('start_official_switch', {
        targetSlotId: slotId,
        noBrowser,
        confirmLogout: true,
      });
      uiState.busy = false;
      render();
      return;
    }

    if (action === 'cancel-switch' || action === 'dismiss-switch') {
      uiState.busy = true;
      render();
      await callServerTool('cancel_official_switch', {});
      uiState.busy = false;
      showToast(action === 'dismiss-switch' ? '已关闭提示' : '已取消切换等待');
      return;
    }

    if (action === 'mark-active') {
      uiState.busy = true;
      render();
      await callServerTool('update_account_slot', { slotId, setActive: true });
      uiState.busy = false;
      showToast('已更新当前活跃槽位');
      return;
    }

    if (action === 'clear-snapshot') {
      uiState.busy = true;
      render();
      await callServerTool('update_account_slot', { slotId, clearSnapshot: true });
      uiState.busy = false;
      showToast('已清除该槽位快照');
      return;
    }

    if (action === 'detect-cli') {
      uiState.busy = true;
      render();
      await callServerTool('get_account_snapshots', { detectCli: true });
      uiState.busy = false;
      showToast('已完成 CLI 检测');
      return;
    }

    if (action === 'refresh') {
      uiState.busy = true;
      render();
      await callServerTool('check_usage', slotId ? { slotId } : {});
      uiState.busy = false;
      showToast('已刷新');
    }
  } catch (err) {
    uiState.busy = false;
    showToast(`操作失败：${err?.message || String(err)}`);
  }
});

// Register handlers BEFORE connect() so no notification is missed.
app.ontoolinput = () => {
  if (!uiState.dashboard) render();
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    uiState.dashboard = result.structuredContent;
    syncPolling();
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot() {
  await app.connect();
  const hostCtx = app.getHostContext();
  if (hostCtx?.theme) applyDocumentTheme(hostCtx.theme);
  if (hostCtx?.styles?.variables) applyHostStyleVariables(hostCtx.styles.variables);
  startTickTimer();

  // Fallback initial fetch if host didn't replay toolresult yet
  if (!uiState.dashboard) {
    try {
      await callServerTool('get_account_snapshots', { detectCli: true });
    } catch {
      // ignore
    }
    render();
  }
}

boot().catch((err) => {
  showToast(`初始化失败：${err?.message || String(err)}`);
});
