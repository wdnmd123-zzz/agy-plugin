# 额度自动续聊 (quota-auto-resume)

Antigravity (AGY) 额度自动续聊插件：当对话因模型额度耗尽或限流暂停后，在后台持续监听配额恢复状态，恢复后自动向该对话发送续聊指令并继续工作。

- **零外部依赖**：纯 Node.js 标准库 + Antigravity 宿主内置 `sidecar_sdk`（无需 `npm install`），跨平台支持 Windows / macOS / Linux。
- **可选数据库兜底**：在 Node.js `22.5+`（支持内置 `node:sqlite`）环境下自动启用本地异常兜底扫描；低版本 Node.js 下自动降级，Hook 实时捕获不受影响。

## 安装

从 [agy-plugin](https://github.com/wdnmd123-zzz/agy-plugin) 克隆后，将 `quota-auto-resume` 目录复制到 Antigravity 全局插件目录即可自动发现：

### Windows (PowerShell)

```powershell
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
$dst = "$env:USERPROFILE\.gemini\config\plugins\quota-auto-resume"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\agy-plugin\quota-auto-resume\*" $dst
```

### macOS / Linux

```bash
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
mkdir -p ~/.gemini/config/plugins/quota-auto-resume
cp -R ./agy-plugin/quota-auto-resume/. ~/.gemini/config/plugins/quota-auto-resume/
```

安装完成后，在 Antigravity 右侧辅助面板（Sidecar）列表打开 **「额度自动续聊」** 即可使用（若未立即出现，完全重启 Antigravity 即可）。

## 目录位置与环境变量

- 插件目录：`~/.gemini/config/plugins/quota-auto-resume/`
- 运行数据：`~/.gemini/config/quota-auto-resume/`（`settings.json`、`state.json`、`events/`），独立于插件目录保存，更新或重装插件不会丢失配置与队列。
- `QUOTA_AUTO_RESUME_DATA_DIR`（可选）：自定义运行数据保存目录。

## 更新与卸载

- **更新**：拉取最新 `agy-plugin` 后覆盖复制 `quota-auto-resume` 目录即可（Sidecar 会监听文件变化并自动重启加载）。
- **卸载**：在 Antigravity 的 Customizations 页面卸载，或直接删除 `~/.gemini/config/plugins/quota-auto-resume` 目录（如需一并清除配置与历史记录，再删除 `~/.gemini/config/quota-auto-resume`）。

## 工作机制

1. **实时捕获 + 本地兜底**：
   - `Stop` / `PreInvocation` Hooks（`hooks/lifecycle.mjs`）捕获 `quota_exhausted`、`rate_limited`、`USER_CANCELED`、`NO_TOOL_CALL` 与新回合启动，通过独立事件文件投递给后台 Sidecar（单写者无竞态）。
   - Sidecar（`sidecars/watcher/server.mjs`）默认开启“本地异常兜底扫描”，每 20 秒检查近期空闲主对话是否残留未处理的额度报错（按指纹去重，不会重复入队已移除/已完成的记录）。
2. **配额恢复判定**：
   - 优先读取 Language Server 的 `RetrieveUserQuotaSummary`：匹配的配额池中**所有**窗口（`5h` 与 `weekly`）均需恢复至 `>= 5%` 才会触发续聊。
   - 若无实时配额摘要（如部分企业/按量账户），则等待错误信息中的重置时间 + 缓冲秒数；若无重置时间，则按 `5m → 15m → 30m → 60m` 退避重试。
   - 无等待任务且面板未打开时不轮询配额接口。
3. **安全自动续聊**：
   - 发送前校验对话未被归档、未删除、未在运行中、且用户在暂停后未手动继续。
   - 使用官方 `agentapi send-message --as-user`（保留原对话所选模型，不传 `--model`）按间隔秒数逐条发送续聊指令。

## 面板功能

启用后可在右侧边栏打开「额度自动续聊」面板：
- 开关「自动恢复开关」与「本地异常兜底扫描」
- 查看各配额池剩余比例与重置倒计时
- 查看/管理等待队列（手动加入当前对话、立即续聊、移除）
- 调整续聊提示词、重置后缓冲秒数、多对话间隔、最大重试次数与限流冷却时间
- 查看与清空最近记录

## 注意事项

- 请保持 Antigravity 桌面端处于运行状态，以便后台 Sidecar 在等待配额重置期间持续监控。
- 本插件仅作用于主对话，自动跳过子代理对话、上下文超限与认证/网络错误。

## 测试

```bash
node --test test/core.test.mjs
```

## License

[MIT](../LICENSE)
