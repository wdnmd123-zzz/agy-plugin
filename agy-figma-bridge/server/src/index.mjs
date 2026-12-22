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
  KEEP_SECRET_SENTINEL,
  addOrUpdateBookmark,
  buildDashboardPayload,
  getFigmaServerEntry,
  loadState,
  parseFigmaUrl,
  removeBookmark,
  resolvePaths,
  restoreBackup,
  saveFigmaConfig,
  saveState,
  toggleFigmaServer,
} from './figma-store.mjs';
import {
  fetchFileStructure,
  fetchNodePreview,
  probeLocalFigmaMcp,
  testFigmaApi,
  triggerAntigravityRefresh,
} from './figma-client.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = fs.existsSync(path.resolve(__dirname, '..', 'plugin.json'))
  ? path.resolve(__dirname, '..')
  : path.resolve(__dirname, '..', '..');

const PATHS = resolvePaths(process.argv);
const APP_URI = 'ui://figma-bridge/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

// Release Windows CWD handle on PLUGIN_ROOT so upgrades/uninstalls never hit EBUSY.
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
  const envPath = (process.env.AGY_FIGMA_BRIDGE_HTML || '').trim();
  const htmlPath = envPath ? path.resolve(envPath) : path.join(PLUGIN_ROOT, 'ui', 'dist', 'app.html');
  return fs.readFileSync(htmlPath, 'utf8');
}

function formatStatusMarkdown(d) {
  const stText = d.status === 'enabled' ? '已启用' : d.status === 'disabled' ? '已暂停' : '未配置';
  const tokenText = d.hasToken ? `已配置（${d.tokenMasked}）` : d.isPlaceholderToken ? '占位符（待填写）' : '未配置';
  const bm = d.bookmarks.find((b) => b.fileKey === d.activeFileKey) || d.bookmarks[0];
  const lines = [
    '### Figma 桥接面板状态（已脱敏）',
    '',
    `- 桥接服务：\`${d.serverKey}\`（**${stText}**${d.packageInfo.version ? ` · v${d.packageInfo.version}` : ''}）`,
    `- Token 状态：${tokenText}`,
    `- 输出格式：\`${d.config.format}\` | 缓存工具：**${d.cachedTools.length}** 个`,
  ];
  if (bm) lines.push(`- 当前默认设计稿：**${bm.name}**（\`${bm.fileKey}\`）`);
  lines.push('', '> 敏感 Token 仅在右侧面板受控编辑与测试，不在对话中输出明文。');
  return lines.join('\n');
}

function okResult(text, structuredContent) {
  return { content: [{ type: 'text', text }], structuredContent };
}

function errResult(message) {
  return { isError: true, content: [{ type: 'text', text: String(message || '操作失败') }] };
}

const APP_ONLY = { ui: { visibility: ['app'] } };

const TOOLS = [
  {
    name: 'open_figma_bridge',
    title: 'Figma 桥接面板',
    description: '打开专为 Figma 本地 MCP 桥接打造的右侧可视化面板：查看连接与 Token 状态、浏览设计稿页面与画板、预览缩略图并安全配置参数。',
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Figma 桥接面板', hideFloatingComposer: true },
          { type: 'global', title: 'Figma 桥接面板' },
        ],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        tab: {
          type: 'string',
          enum: ['overview', 'browser', 'config', 'diag'],
          description: '可选：默认打开的页签。',
        },
      },
    },
  },
  {
    name: 'get_figma_bridge_status',
    title: '查看 Figma 桥接状态（脱敏）',
    description: '快速查看本机 figma-developer-mcp 桥接状态、版本、Token 脱敏信息、缓存工具数与已收藏设计稿（只读）。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'app_load_dashboard',
    title: '刷新 Figma 看板',
    _meta: APP_ONLY,
    description: '应用内部调用：刷新完整脱敏看板数据。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'app_health_check',
    title: '全面联调检测',
    _meta: APP_ONLY,
    description: '应用内部调用：并行测试 Figma REST API 与本地 figma-developer-mcp stdio 握手。',
    inputSchema: {
      type: 'object',
      properties: {
        fileKey: { type: 'string' },
      },
    },
  },
  {
    name: 'app_fetch_structure',
    title: '拉取设计稿页面与画板',
    _meta: APP_ONLY,
    description: '应用内部调用：通过 Figma API depth=2 拉取页面和顶层画板列表。',
    inputSchema: {
      type: 'object',
      properties: {
        fileKey: { type: 'string' },
      },
      required: ['fileKey'],
    },
  },
  {
    name: 'app_preview_node',
    title: '预览画板缩略图',
    _meta: APP_ONLY,
    description: '应用内部调用：拉取指定画板元数据与内联 base64 PNG 缩略图。',
    inputSchema: {
      type: 'object',
      properties: {
        fileKey: { type: 'string' },
        nodeId: { type: 'string' },
      },
      required: ['fileKey', 'nodeId'],
    },
  },
  {
    name: 'app_parse_and_save_bookmark',
    title: '解析并收藏 Figma 链接',
    _meta: APP_ONLY,
    description: '应用内部调用：解析 Figma URL 或 fileKey 并保存到书签列表。',
    inputSchema: {
      type: 'object',
      properties: {
        urlOrKey: { type: 'string' },
        name: { type: 'string' },
      },
      required: ['urlOrKey'],
    },
  },
  {
    name: 'app_delete_bookmark',
    title: '移除 Figma 书签',
    _meta: APP_ONLY,
    description: '应用内部调用：删除指定 fileKey 的书签。',
    inputSchema: {
      type: 'object',
      properties: {
        fileKey: { type: 'string' },
      },
      required: ['fileKey'],
    },
  },
  {
    name: 'app_get_config_detail',
    title: '读取 Figma 配置详情',
    _meta: APP_ONLY,
    description: '应用内部调用：读取配置详情（默认脱敏，可选显示明文 Token）。',
    inputSchema: {
      type: 'object',
      properties: {
        revealToken: { type: 'boolean' },
      },
    },
  },
  {
    name: 'app_save_config',
    title: '保存 Figma MCP 配置',
    _meta: APP_ONLY,
    description: '应用内部调用：安全更新 figma-developer-mcp 配置并自动备份。',
    inputSchema: {
      type: 'object',
      properties: {
        binPath: { type: 'string' },
        token: { type: 'string' },
        keepToken: { type: 'boolean' },
        format: { type: 'string', enum: ['tree', 'yaml', 'json'] },
        imageDir: { type: 'string' },
        proxy: { type: 'string' },
        noTelemetry: { type: 'boolean' },
        skipImageDownloads: { type: 'boolean' },
        tokenExpiresDays: { type: 'number' },
      },
    },
  },
  {
    name: 'app_test_token',
    title: '测试 Figma Token',
    _meta: APP_ONLY,
    description: '应用内部调用：测试当前或候选 Token 能否正常访问 Figma API。',
    inputSchema: {
      type: 'object',
      properties: {
        token: { type: 'string' },
        fileKey: { type: 'string' },
      },
    },
  },
  {
    name: 'app_toggle_figma_mcp',
    title: '启停 Figma MCP 服务',
    _meta: APP_ONLY,
    description: '应用内部调用：暂停或恢复 figma-developer-mcp（保留原配置与 Token）。',
    inputSchema: {
      type: 'object',
      properties: {
        enable: { type: 'boolean' },
      },
      required: ['enable'],
    },
  },
  {
    name: 'app_restore_backup',
    title: '恢复历史备份',
    _meta: APP_ONLY,
    description: '应用内部调用：从历史备份恢复 mcp_config.json。',
    inputSchema: {
      type: 'object',
      properties: {
        filename: { type: 'string' },
      },
      required: ['filename'],
    },
  },
  {
    name: 'app_refresh_mcp',
    title: '通知 Antigravity 重载 Figma MCP',
    _meta: APP_ONLY,
    description: '应用内部调用：尝试调用 RefreshMcpServers 重载 figma-developer-mcp。',
    inputSchema: { type: 'object', properties: {} },
  },
];

const server = new Server(
  { name: 'agy-figma-bridge', version: '1.0.0' },
  { capabilities: { tools: {}, resources: {} } }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'Figma 桥接面板',
      description: '专为 Figma 本地 MCP 桥接打造的可视化诊断、浏览与配置面板',
      mimeType: APP_MIME,
      _meta: { ui: { prefersBorder: false } },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
  if (req.params.uri !== APP_URI) {
    throw new Error(`未知资源 URI: ${req.params.uri}`);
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

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  try {
    switch (name) {
      case 'open_figma_bridge': {
        const dash = buildDashboardPayload(PATHS);
        if (args.tab) dash.initialTab = args.tab;
        return okResult(formatStatusMarkdown(dash), dash);
      }

      case 'get_figma_bridge_status': {
        const dash = buildDashboardPayload(PATHS);
        return okResult(formatStatusMarkdown(dash), dash);
      }

      case 'app_load_dashboard': {
        return okResult('ok', buildDashboardPayload(PATHS));
      }

      case 'app_health_check': {
        const entry = getFigmaServerEntry(PATHS);
        const st = loadState(PATHS);
        const targetKey = args.fileKey || st.activeFileKey || '';
        const [api, stdio] = await Promise.all([
          testFigmaApi(entry.rawToken, targetKey),
          probeLocalFigmaMcp(entry.rawConfig),
        ]);
        const health = { checkedAt: new Date().toISOString(), api, stdio };
        st.lastHealth = health;
        saveState(PATHS, st);
        return okResult(
          api.ok && stdio.ok ? '联调检测全部通过' : '部分检测未通过，请查看详情',
          { ...buildDashboardPayload(PATHS), health }
        );
      }

      case 'app_fetch_structure': {
        const entry = getFigmaServerEntry(PATHS);
        const structure = await fetchFileStructure(entry.rawToken, args.fileKey);
        // Update bookmark display name if matched
        const st = loadState(PATHS);
        const bm = st.bookmarks.find((b) => b.fileKey === args.fileKey);
        if (bm && structure.fileName) {
          bm.name = structure.fileName;
          st.activeFileKey = args.fileKey;
          saveState(PATHS, st);
        }
        return okResult('ok', { structure, activeFileKey: args.fileKey });
      }

      case 'app_preview_node': {
        const entry = getFigmaServerEntry(PATHS);
        const preview = await fetchNodePreview(entry.rawToken, args.fileKey, args.nodeId);
        return okResult('ok', preview);
      }

      case 'app_parse_and_save_bookmark': {
        const parsed = parseFigmaUrl(args.urlOrKey);
        const st = addOrUpdateBookmark(PATHS, {
          fileKey: parsed.fileKey,
          name: args.name || '',
          nodeId: parsed.nodeId,
          url: parsed.url,
        });
        return okResult('已解析并加入书签', {
          parsed,
          bookmarks: st.bookmarks,
          activeFileKey: st.activeFileKey,
        });
      }

      case 'app_delete_bookmark': {
        const st = removeBookmark(PATHS, args.fileKey);
        return okResult('已移除书签', {
          bookmarks: st.bookmarks,
          activeFileKey: st.activeFileKey,
        });
      }

      case 'app_get_config_detail': {
        const entry = getFigmaServerEntry(PATHS);
        return okResult('ok', {
          revealed: Boolean(args.revealToken),
          tokenValue: args.revealToken ? entry.rawToken : entry.tokenMasked,
          keepSentinel: KEEP_SECRET_SENTINEL,
          hasToken: entry.hasToken,
          config: {
            binPath: entry.parsedArgs.binPath,
            format: entry.parsedArgs.format,
            imageDir: entry.parsedArgs.imageDir,
            proxy: entry.parsedArgs.proxy,
            noTelemetry: entry.parsedArgs.noTelemetry,
            skipImageDownloads: entry.parsedArgs.skipImageDownloads,
          },
        });
      }

      case 'app_save_config': {
        const saved = saveFigmaConfig(PATHS, args);
        return okResult('已保存 Figma MCP 配置', { ...buildDashboardPayload(PATHS), lastAction: saved });
      }

      case 'app_test_token': {
        const entry = getFigmaServerEntry(PATHS);
        const st = loadState(PATHS);
        const candidate = (args.token && args.token !== KEEP_SECRET_SENTINEL)
          ? String(args.token).trim()
          : entry.rawToken;
        const targetKey = args.fileKey || st.activeFileKey || '';
        const api = await testFigmaApi(candidate, targetKey);
        return okResult(api.ok ? `Token 有效（${api.latencyMs}ms）` : `Token 验证失败: ${api.error}`, { api });
      }

      case 'app_toggle_figma_mcp': {
        const toggled = toggleFigmaServer(PATHS, Boolean(args.enable));
        return okResult(toggled.enabled ? '已启用 Figma MCP' : '已暂停 Figma MCP', {
          ...buildDashboardPayload(PATHS),
          lastAction: toggled,
        });
      }

      case 'app_restore_backup': {
        const restored = restoreBackup(PATHS, args.filename);
        return okResult(`已恢复备份 ${restored.restored}`, {
          ...buildDashboardPayload(PATHS),
          lastAction: restored,
        });
      }

      case 'app_refresh_mcp': {
        const res = await triggerAntigravityRefresh();
        return okResult(res.message, res);
      }

      default:
        return errResult(`未知工具: ${name}`);
    }
  } catch (err) {
    return errResult(err?.message || String(err));
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
