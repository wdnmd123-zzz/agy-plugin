# agy-claude

Antigravity (AGY) 的 **Claude Code 实时协作插件（MCP App Plugin）**：让 Antigravity 负责调研、规划、审查与验收，将具体编码任务派发给本机 Claude Code 执行，并在 Antigravity 侧边栏里像 VS Code Claude 插件一样实时可视、随时控制。

## 核心特性

- **类 VS Code Claude Code 侧边栏面板**：
  - 自动读取本机 `~/.claude/settings.json` 的 `modelPicker.options` 模型列表（完整兼容自定义代理/路由模型，如 DeepSeek 等，且绝不读取或暴露任何密钥）；
  - 5 档圆点思考强度切换（`low` / `medium` / `high` / `xhigh` / `max`）；
  - 权限模式切换（`自动模式`、`自动改文件`、`仅规划`、`手动确认`、`仅白名单`、`跳过权限`）；
  - **工作目录默认自动跟随当前 Antigravity 对话的工作区**：通过内置 `SessionStart` / `PreInvocation` Hook 记录各对话目录并按对话隔离匹配，也支持在 ⚙ 设置里随时改为固定目录；
  - 侧边栏配置自动持久化，**Antigravity 通过插件派发任务时默认直接沿用你的当前面板选择**。
- **实时流式执行监控**：
  - 基于 `claude -p --output-format stream-json --verbose --include-partial-messages`；
  - 实时展示可折叠的思考过程（原地增量更新，展开滚轮阅读不跳回顶部）、工具调用卡片（`Read` / `Edit` / `Write` / `Bash` 等）、改动文件一键在 Antigravity 中打开、轮次与耗时；
  - 支持随时点击停止、切换历史任务（区分 `Antigravity 派发` 与 `手动发送`），以及在底部输入框直接手动发指令或续聊（`--resume`）。
- **内置 `useClaude` 协作 Skill**：
  - 在对话中输入 `/useClaude` 或说“你规划，让 Claude 执行”，Antigravity 自动走“规划 → 插件派发 → 侧边栏实时直播 → 独立校验验收 → 失败自动带 `sessionId` 续聊返工”的完整闭环。

---

## 环境要求

- Node.js `>= 20`
- 本机已安装并配置好 Claude Code CLI（`claude` 命令可用）

## 安装

### Windows (PowerShell)

```powershell
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
Copy-Item -Recurse -Force ".\agy-plugin\agy-claude" "$env:USERPROFILE\.gemini\config\plugins\agy-claude"
Set-Location "$env:USERPROFILE\.gemini\config\plugins\agy-claude"
npm install --omit=dev
```

### macOS / Linux

```bash
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
cp -R ./agy-plugin/agy-claude ~/.gemini/config/plugins/agy-claude
cd ~/.gemini/config/plugins/agy-claude && npm install --omit=dev
```

安装完成后：
1. 在 Antigravity 右侧辅助面板点 **`+` → `agy-claude`**（或从左侧边栏点击 `agy-claude`）打开控制与监控面板；
2. 在新对话中输入 `/useClaude` 或直接让 Antigravity 规划并派发给 Claude Code 执行。

---

## 二次开发

```bash
npm install
npm run build:ui   # 将 ui/template.html + ui/src/app.js 打包为单文件 ui/dist/app.html
```

修改前端重新执行 `npm run build:ui` 后，在面板右上角 ⚙ 设置里点 **“↻ 刷新插件”** 即可热加载新界面，无需关闭再打开面板；修改 `server/index.mjs` 后同样点“刷新插件”：服务进程无法自行重启（宿主没有把刷新接口凭据交给它），所以面板会在对话里请 Antigravity 代为调用官方 `RefreshMcpServers`；也可以手动在 MCP Servers 设置中重启 `agy-claude_runner`。

## License

[MIT](../LICENSE)
