# agy-plugin

**Antigravity (AGY)** 插件合集，按独立子目录组织，可按需单独安装或整库克隆。

## 插件列表

| 插件目录 | 名称 | 说明 | 依赖 |
| :--- | :--- | :--- | :--- |
| [`agy-account-hub/`](./agy-account-hub) | **账号用量与切换** | 合规的 Antigravity 双账号用量看板与官方 OAuth 切换助手：调用官方 `agy` CLI 查看实时配额、保存另一账号纯元数据快照与重置倒计时，并一键引导官方登出与重新登录（附 `account-hub` Skill）。 | Node.js 20+、官方 `agy` CLI（`v1.5.22+`）、`npm install --omit=dev` |
| [`agy-claude-codex/`](./agy-claude-codex) | **agy-Claude/Codex** | Antigravity 规划验收 + 本机 Claude Code / OpenAI Codex **双引擎**执行协作插件：同一侧边栏面板内一键切换引擎，两套模型、思考/推理强度与权限模式独立保存互不覆盖；内置类 VS Code 实时思考与工具调用流、停止与续聊，并附 `useClaude` / `useCodex` 两个编排 Skill。 | Node.js 20+、`claude` 和/或 `codex` CLI（零第三方运行时依赖，复制即用） |
| [`agy-pulse/`](./agy-pulse) | **agy-pulse** | 防静默进度提醒插件：带右侧边栏控制面板（Sidecar UI），一键开关、阈值调节与静默状态监测，防止深思考模型在长工具链中长时间静默。 | 零外部依赖（Node.js 标准库） |
| [`quota-auto-resume/`](./quota-auto-resume) | **额度自动续聊** | 监听因模型额度耗尽或限流暂停的主对话，后台监测配额池恢复后自动通过官方 `agentapi` 发送续聊指令并继续工作（带 Sidecar 控制面板与队列管理）。 | 零外部依赖（Node.js 标准库；推荐 Node.js `22.5+` 以启用本地数据库兜底扫描） |
| [`taskbar-flash/`](./taskbar-flash) | **Taskbar Flash** | Windows 专用：Antigravity 窗口在后台/最小化时，Agent 任务完成（`Stop` Hook）后让任务栏图标橙色闪烁，直到切回窗口；自动跳过用户取消、仍有后台任务等情况。 | 仅 Windows（自带编译好的 `flash-taskbar.exe`，可用 `csc.exe` 重新编译） |

---

## 快速安装

先将本仓库克隆到本地任意目录，再将需要的插件子目录复制到 Antigravity 全局插件目录 `~/.gemini/config/plugins/`：

### Windows (PowerShell)

```powershell
# 1. 克隆仓库
git clone https://github.com/wdnmd123-zzz/agy-plugin.git

# 2. 按需安装 agy-account-hub（账号用量与切换，需 npm install --omit=dev 与官方 agy CLI）
$dst = "$env:USERPROFILE\.gemini\config\plugins\agy-account-hub"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\agy-plugin\agy-account-hub\*" $dst
Push-Location $dst
npm install --omit=dev
Pop-Location

# 3. 按需安装 agy-Claude/Codex（双引擎，零第三方运行时依赖，复制即用）
$dst = "$env:USERPROFILE\.gemini\config\plugins\agy-claude-codex"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Get-ChildItem -Path $dst -Force | Remove-Item -Recurse -Force
Copy-Item -Recurse -Force ".\agy-plugin\agy-claude-codex\*" $dst

# 4. 按需安装 agy-pulse（零依赖，复制即生效）
Copy-Item -Recurse -Force ".\agy-plugin\agy-pulse" "$env:USERPROFILE\.gemini\config\plugins\agy-pulse"

# 5. 按需安装 quota-auto-resume（零依赖，复制即生效）
$dst = "$env:USERPROFILE\.gemini\config\plugins\quota-auto-resume"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\agy-plugin\quota-auto-resume\*" $dst

# 6. 按需安装 taskbar-flash（仅 Windows，复制即生效）
Copy-Item -Recurse -Force ".\agy-plugin\taskbar-flash" "$env:USERPROFILE\.gemini\config\plugins\taskbar-flash"
```

### macOS / Linux

```bash
# 1. 克隆仓库
git clone https://github.com/wdnmd123-zzz/agy-plugin.git

# 2. 按需安装 agy-account-hub（账号用量与切换，需 npm install --omit=dev 与官方 agy CLI）
mkdir -p ~/.gemini/config/plugins/agy-account-hub
cp -R ./agy-plugin/agy-account-hub/. ~/.gemini/config/plugins/agy-account-hub/
(cd ~/.gemini/config/plugins/agy-account-hub && npm install --omit=dev)

# 3. 按需安装 agy-Claude/Codex（双引擎，零第三方运行时依赖，复制即用）
mkdir -p ~/.gemini/config/plugins/agy-claude-codex
rm -rf ~/.gemini/config/plugins/agy-claude-codex/*
cp -R ./agy-plugin/agy-claude-codex/. ~/.gemini/config/plugins/agy-claude-codex/

# 4. 按需安装 agy-pulse
cp -R ./agy-plugin/agy-pulse ~/.gemini/config/plugins/agy-pulse

# 5. 按需安装 quota-auto-resume
mkdir -p ~/.gemini/config/plugins/quota-auto-resume
cp -R ./agy-plugin/quota-auto-resume/. ~/.gemini/config/plugins/quota-auto-resume/
```

> [!WARNING]
> **关于 MCP 插件（`agy-account-hub`、`agy-claude-codex`）的生效方式（重要）**
> - **非 Antigravity (AGY) 环境安装（外部终端、Claude Code、Codex、Cursor 等）**：文件复制完成后**必须完全退出并重启 Antigravity**。切勿仅按 `Ctrl + R` / `Cmd + R` 重载窗口，否则「已安装」里可见但 MCP 标签页会一直 `Starting...` 转圈、右侧插件栏不会出现。
> - **在 Antigravity 自身对话内安装 `agy-claude-codex`**：请按 [agy-Claude/Codex 安装指引](./agy-claude-codex/README.md#安装) 执行，仅当步骤 5 自动调用 `RefreshMcpServers` 并输出 `HOT_RELOAD_OK` 时，才可免重启（按 `Ctrl + R` / `Cmd + R` 重载窗口即可）。

详情见各子目录 README：
- [账号用量与切换（agy-account-hub）使用说明](./agy-account-hub/README.md)
- [agy-Claude/Codex 使用说明](./agy-claude-codex/README.md)
- [agy-pulse 使用说明](./agy-pulse/README.md)
- [额度自动续聊（quota-auto-resume）使用说明](./quota-auto-resume/README.md)
- [taskbar-flash 使用说明](./taskbar-flash/README.md)

## License

[MIT](./LICENSE)
