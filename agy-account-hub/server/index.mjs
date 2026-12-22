import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  INSTALL_HINT,
  checkLoginStatus,
  createSwitchController,
  fetchLiveUsage,
  getCliInfo,
  resolveAgyBinary,
} from './agy-cli.mjs';
import {
  VALID_SLOT_IDS,
  enrichSlotsWithCountdowns,
  loadState,
  resolveDataDir,
  resolveSlotIdForAccount,
  saveSnapshotToSlot,
  updateSlot,
} from './store.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = resolveDataDir(process.argv);
const APP_URI = 'ui://account-hub/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

// Release Windows directory handle on PLUGIN_ROOT so upgrades/uninstalls never fail with EBUSY.
try {
  const curCwd = path.resolve(process.cwd()).toLowerCase();
  const rootAbs = PLUGIN_ROOT.toLowerCase();
  if (curCwd === rootAbs || curCwd.startsWith(rootAbs + path.sep)) {
    process.chdir(os.homedir());
  }
} catch {
  // ignore
}

function readAppHtml() {
  const envPath = (process.env.AGY_ACCOUNT_HUB_HTML || '').trim();
  const htmlPath = envPath ? path.resolve(envPath) : path.join(PLUGIN_ROOT, 'ui', 'dist', 'app.html');
  return fs.readFileSync(htmlPath, 'utf8');
}

const switchController = createSwitchController({
  dataDir: DATA_DIR,
  onBeforeLogout: async (binPath) => {
    const auth = await checkLoginStatus(binPath);
    if (auth.signedIn === true) {
      const state = loadState(DATA_DIR);
      const { slotId: targetId } = resolveSlotIdForAccount(state, {
        accountHint: auth.accountHint,
      });
      if (auth.accountHint) {
        updateSlot(DATA_DIR, {
          slotId: targetId,
          accountHint: auth.accountHint,
          setActive: true,
        });
      }
      const usage = await fetchLiveUsage(binPath);
      if (usage.ok || usage.groups.length > 0 || usage.summaryText) {
        saveSnapshotToSlot(DATA_DIR, targetId, usage);
      }
      return { previousEmail: auth.accountHint || '' };
    }
    return { previousEmail: '' };
  },
  onCompleted: async ({ binPath, targetSlotId }) => {
    const auth = await checkLoginStatus(binPath);
    const state = loadState(DATA_DIR);
    const { slotId: targetId } = resolveSlotIdForAccount(state, {
      accountHint: auth.accountHint,
      requestedSlotId: targetSlotId,
    });

    updateSlot(DATA_DIR, {
      slotId: targetId,
      accountHint: auth.accountHint || undefined,
      setActive: true,
    });

    const usage = await fetchLiveUsage(binPath);
    if (usage.ok || usage.groups.length > 0 || usage.summaryText) {
      saveSnapshotToSlot(DATA_DIR, targetId, usage);
    }
  },
});

async function buildDashboard({ refresh = false, slotId = null, saveSnapshot = true } = {}) {
  const nowMs = Date.now();
  const bin = await resolveAgyBinary();
  const cli = await getCliInfo(bin.path);
  let switchState = switchController.getSwitchState();
  let auth = { checked: false, signedIn: null, accountHint: '', detail: cli.installed ? '尚未检查登录态' : 'CLI 未安装' };
  let liveError = null;
  let refreshedSlotId = null;

  if (bin.installed && bin.path) {
    auth = await checkLoginStatus(bin.path);
    if (auth.signedIn === true) {
      const rec = switchController.reconcileWithAuth(auth);
      const effectiveRefresh = refresh || rec.shouldRefreshUsage;
      const requestedSlot = slotId || rec.targetSlotId || null;

      const stateBefore = loadState(DATA_DIR);
      const { slotId: targetId, matchedBy } = resolveSlotIdForAccount(stateBefore, {
        accountHint: auth.accountHint,
        requestedSlotId: requestedSlot,
      });
      const targetSlot = stateBefore.slots.find((s) => s.id === targetId);
      const currentHint = (targetSlot?.accountHint || '').trim();
      const nextHint = (auth.accountHint || '').trim();

      if (matchedBy === 'email' || effectiveRefresh) {
        const shouldSwitchActive = targetId !== stateBefore.activeSlotId;
        const shouldUpdateHint = Boolean(nextHint) && matchedBy !== 'email' && currentHint !== nextHint;
        if (shouldSwitchActive || shouldUpdateHint) {
          updateSlot(DATA_DIR, {
            slotId: targetId,
            accountHint: shouldUpdateHint ? nextHint : undefined,
            setActive: true,
          });
        }
      }

      if (effectiveRefresh) {
        const usage = await fetchLiveUsage(bin.path);
        if (usage.ok || usage.groups.length > 0 || usage.summaryText) {
          if (saveSnapshot) {
            saveSnapshotToSlot(DATA_DIR, targetId, usage);
            refreshedSlotId = targetId;
          }
          if (rec.shouldRefreshUsage) {
            switchState = switchController.markUsageRefreshed(auth.accountHint);
          }
        } else {
          liveError = usage.error || '读取用量失败';
        }
        if (!usage.ok && usage.error) {
          liveError = usage.error;
        }
      }
    } else if (refresh && auth.signedIn === false) {
      const isSwitching = ['logging_out', 'awaiting_login', 'refreshing_usage'].includes(switchState.status);
      if (!isSwitching) {
        liveError = '当前 agy CLI 未登录，请先运行 agy login 或在面板触发官方登录。';
      }
    }
  }

  switchState = switchController.getSwitchState();
  const state = loadState(DATA_DIR);
  const slots = enrichSlotsWithCountdowns(state.slots, state.activeSlotId, nowMs);

  return {
    now: new Date(nowMs).toISOString(),
    activeSlotId: state.activeSlotId,
    refreshedSlotId,
    liveError,
    cli,
    auth,
    installHint: INSTALL_HINT,
    slots,
    switchState,
    compliance: {
      officialCliOnly: true,
      storesTokens: false,
      autoFailover: false,
    },
  };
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

function formatDashboardMarkdown(dashboard, headline = '') {
  const lines = [];
  if (headline) lines.push(headline, '');

  if (!dashboard.cli.installed) {
    lines.push('**CLI 状态**：未检测到官方 `agy` CLI（需 `v1.5.22+`）。');
    lines.push(`Windows PowerShell 安装命令：\`${INSTALL_HINT.windowsPowershell}\``);
    lines.push('');
  } else {
    const authText =
      dashboard.auth.signedIn === true
        ? `已登录${dashboard.auth.accountHint ? ` (${dashboard.auth.accountHint})` : ''}`
        : dashboard.auth.signedIn === false
          ? '未登录'
          : '状态未知';
    lines.push(`**CLI**：${dashboard.cli.version} | **登录态**：${authText}`);
    if (dashboard.liveError) lines.push(`**提示**：${dashboard.liveError}`);
    lines.push('');
  }

  for (const slot of dashboard.slots) {
    const role = slot.isActive ? '当前活跃' : '快照';
    lines.push(`### ${slot.label}（${role}）${slot.accountHint ? ` - ${slot.accountHint}` : ''}`);
    if (!slot.snapshot) {
      lines.push('- 暂无用量快照');
    } else if (slot.snapshot.groups.length > 0) {
      for (const group of slot.snapshot.groups) {
        const parts = group.buckets.map((b) => {
          const pct = b.remainingPercent !== null ? `${b.remainingPercent}%` : '未知';
          const reset = b.resetTime
            ? b.likelyReset
              ? '预计已重置'
              : `${formatDuration(b.resetInMs)}后重置`
            : '无重置时间';
          return `${b.label}: 剩余 ${pct}（${reset}）`;
        });
        lines.push(`- **${group.name}**：${parts.join('；')}`);
      }
      lines.push(`- 采集时间：${slot.snapshot.capturedAt || '未知'}`);
    } else if (slot.snapshot.summaryText) {
      lines.push(`- ${slot.snapshot.summaryText}`);
      lines.push(`- 采集时间：${slot.snapshot.capturedAt || '未知'}`);
    }
    lines.push('');
  }

  lines.push('> 合规说明：仅通过官方 `agy` CLI 读取当前登录账号状态并引导官方 OAuth 切换，不存储或替换任何 Token。');
  return lines.join('\n');
}

const TOOLS = [
  {
    name: 'open_account_hub',
    title: '账号用量与切换',
    description:
      '打开合规的 Antigravity 双账号用量与官方 OAuth 切换看板面板。从入口启动时参数为空，默认刷新当前活跃账号实时用量并与另一账号快照对比。',
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '账号用量与切换' },
          { type: 'global', title: '账号用量与切换' },
        ],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        refresh: {
          type: 'boolean',
          description: '是否调用官方 agy usage --json 刷新当前登录账号实时用量，默认 true。',
        },
        slotId: {
          type: 'string',
          enum: VALID_SLOT_IDS,
          description: '可选：将本次实时快照写入的槽位 ID（slot-a 或 slot-b）。',
        },
      },
    },
  },
  {
    name: 'check_usage',
    title: '刷新当前账号实时用量',
    description:
      '调用官方 agy login --status 与 agy usage --json 查询当前已登录账号实时配额，并保存纯元数据快照到对应槽位。',
    inputSchema: {
      type: 'object',
      properties: {
        slotId: {
          type: 'string',
          enum: VALID_SLOT_IDS,
          description: '可选：目标槽位 ID（slot-a 或 slot-b），默认写入当前活跃槽位。',
        },
        saveSnapshot: {
          type: 'boolean',
          description: '是否将查询到的纯元数据快照持久化到本地 state.json，默认 true。',
        },
      },
    },
  },
  {
    name: 'get_account_snapshots',
    title: '获取双账号快照对比',
    description:
      '快速读取两个账号槽位的本地纯元数据快照、实时计算的重置倒计时以及当前切换流程状态。',
    inputSchema: {
      type: 'object',
      properties: {
        detectCli: {
          type: 'boolean',
          description: '是否检测本地 agy CLI 安装与登录状态，默认 true。',
        },
      },
    },
  },
  {
    name: 'update_account_slot',
    title: '更新账号槽位元数据',
    description:
      '更新指定账号槽位的备注名称、账号邮箱提示、说明、设为当前活跃槽位或清除旧快照（仅纯元数据，不含任何凭据）。',
    inputSchema: {
      type: 'object',
      properties: {
        slotId: {
          type: 'string',
          enum: VALID_SLOT_IDS,
          description: '槽位 ID：slot-a 或 slot-b。',
        },
        label: { type: 'string', description: '槽位显示名称（如 个人号 / 工作号）。' },
        accountHint: { type: 'string', description: '可选账号邮箱提示（仅用于区分展示）。' },
        note: { type: 'string', description: '可选备注。' },
        setActive: { type: 'boolean', description: '是否将该槽位标记为当前已登录活跃账号。' },
        clearSnapshot: { type: 'boolean', description: '是否清除该槽位已缓存的用量快照。' },
      },
      required: ['slotId'],
    },
  },
  {
    name: 'start_official_switch',
    title: '触发官方 OAuth 账号切换',
    description:
      '先自动保存当前账号快照，然后弹出独立交互式终端窗口执行官方 agy logout（会暂时清除桌面端与 CLI 共享登录态）和 agy login 引导用户完成 Google OAuth 登录。必须在用户确认后传入 confirmLogout: true。',
    inputSchema: {
      type: 'object',
      properties: {
        targetSlotId: {
          type: 'string',
          enum: VALID_SLOT_IDS,
          description: '切换完成后希望激活并记录快照的目标槽位（slot-a 或 slot-b）。',
        },
        noBrowser: {
          type: 'boolean',
          description: '是否附加 --no-browser 参数，在独立终端窗口输出官方授权链接并等待粘贴授权码。',
        },
        confirmLogout: {
          type: 'boolean',
          description: '必须为 true 才会弹出独立终端并执行官方 agy logout 登出当前会话。',
        },
      },
      required: ['confirmLogout'],
    },
  },
  {
    name: 'poll_switch_status',
    title: '查询官方切换进度',
    description: '返回当前官方登出/登录切换流程的实时状态及最新双账号看板数据。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'cancel_official_switch',
    title: '取消官方切换等待',
    description: '终止当前正在等待浏览器授权的官方 agy login 进程。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

const server = new Server(
  {
    name: 'agy-account-hub',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: '账号用量与切换面板',
      description: '合规的 Antigravity 双账号用量对比与官方 OAuth 切换界面',
      mimeType: APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`未知资源 URI: ${request.params.uri}`);
  }
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: readAppHtml(),
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: rawArgs } = request.params;
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  if (name === 'open_account_hub') {
    const refresh = args.refresh !== false;
    const dashboard = await buildDashboard({
      refresh,
      slotId: typeof args.slotId === 'string' ? args.slotId : null,
      saveSnapshot: true,
    });
    return {
      content: [{ type: 'text', text: formatDashboardMarkdown(dashboard, '已打开「账号用量与切换」看板。') }],
      structuredContent: dashboard,
    };
  }

  if (name === 'check_usage') {
    const dashboard = await buildDashboard({
      refresh: true,
      slotId: typeof args.slotId === 'string' ? args.slotId : null,
      saveSnapshot: args.saveSnapshot !== false,
    });
    return {
      content: [{ type: 'text', text: formatDashboardMarkdown(dashboard, '已完成当前账号实时用量检查。') }],
      structuredContent: dashboard,
    };
  }

  if (name === 'get_account_snapshots') {
    const detectCli = args.detectCli !== false;
    let dashboard;
    if (detectCli) {
      dashboard = await buildDashboard({ refresh: false });
    } else {
      const nowMs = Date.now();
      const state = loadState(DATA_DIR);
      dashboard = {
        now: new Date(nowMs).toISOString(),
        activeSlotId: state.activeSlotId,
        refreshedSlotId: null,
        liveError: null,
        cli: { installed: false, path: null, version: null, installHint: INSTALL_HINT },
        auth: { checked: false, signedIn: null, accountHint: '', detail: '未检测' },
        installHint: INSTALL_HINT,
        slots: enrichSlotsWithCountdowns(state.slots, state.activeSlotId, nowMs),
        switchState: switchController.getSwitchState(),
        compliance: {
          officialCliOnly: true,
          storesTokens: false,
          autoFailover: false,
        },
      };
    }
    return {
      content: [{ type: 'text', text: formatDashboardMarkdown(dashboard, '已读取双账号用量快照对比。') }],
      structuredContent: dashboard,
    };
  }

  if (name === 'update_account_slot') {
    const slotId = typeof args.slotId === 'string' ? args.slotId : '';
    updateSlot(DATA_DIR, {
      slotId,
      label: args.label,
      accountHint: args.accountHint,
      note: args.note,
      setActive: args.setActive === true,
      clearSnapshot: args.clearSnapshot === true,
    });
    const dashboard = await buildDashboard({ refresh: false });
    return {
      content: [{ type: 'text', text: formatDashboardMarkdown(dashboard, `已更新槽位 \`${slotId}\` 的元数据。`) }],
      structuredContent: dashboard,
    };
  }

  if (name === 'start_official_switch') {
    if (args.confirmLogout !== true) {
      const dashboard = await buildDashboard({ refresh: false });
      return {
        content: [
          {
            type: 'text',
            text:
              '尚未执行登出：官方切换会先保存当前账号快照，再弹出独立终端窗口执行 `agy logout`（会清除桌面端与 CLI 共享登录态，直至新登录完成）和交互式 `agy login`。请先向用户确认后再以 `confirmLogout: true` 调用。',
          },
        ],
        structuredContent: {
          ...dashboard,
          confirmationRequired: true,
        },
      };
    }

    const targetSlotId = VALID_SLOT_IDS.includes(args.targetSlotId) ? args.targetSlotId : null;
    const targetSlot = loadState(DATA_DIR).slots.find((s) => s.id === targetSlotId);
    const outcome = await switchController.startSwitch({
      targetSlotId,
      targetLabel: targetSlot?.label || targetSlotId || '',
      noBrowser: args.noBrowser === true,
    });
    const dashboard = await buildDashboard({ refresh: false });
    const msg = outcome.started
      ? `已启动官方 OAuth 切换流程：${outcome.switchState.message}`
      : `未能启动切换：${outcome.reason || outcome.switchState.error || '未知原因'}`;
    return {
      content: [{ type: 'text', text: msg }],
      structuredContent: {
        ...dashboard,
        switchStarted: outcome.started,
        confirmationRequired: false,
      },
    };
  }

  if (name === 'poll_switch_status') {
    const dashboard = await buildDashboard({ refresh: false });
    const st = dashboard.switchState;
    return {
      content: [{ type: 'text', text: `切换状态：${st.status}${st.message ? ` — ${st.message}` : ''}` }],
      structuredContent: dashboard,
    };
  }

  if (name === 'cancel_official_switch') {
    const outcome = switchController.cancelSwitch();
    const dashboard = await buildDashboard({ refresh: false });
    const text = outcome.cancelled
      ? '已取消官方切换等待。'
      : outcome.dismissed
        ? '已关闭切换状态提示。'
        : '当前没有进行中的切换流程。';
    return {
      content: [{ type: 'text', text }],
      structuredContent: dashboard,
    };
  }

  throw new Error(`未知工具: ${name}`);
});

const transport = new StdioServerTransport();
await server.connect(transport);
