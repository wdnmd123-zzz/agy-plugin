# agy-plugin

自研的 **Antigravity (AGY)** 插件合集，按独立子目录组织，可按需单独安装或整库克隆。

## 插件列表

| 插件目录 | 名称 | 说明 | 依赖 |
| :--- | :--- | :--- | :--- |
| [`agy-claude-codex/`](./agy-claude-codex) | **agy-Claude/Codex** | Antigravity 规划验收 + 本机 Claude Code / OpenAI Codex **双引擎**执行协作插件：同一侧边栏面板内一键切换引擎，两套模型、思考/推理强度与权限模式独立保存互不覆盖；内置类 VS Code 实时思考与工具调用流、停止与续聊，并附 `useClaude` / `useCodex` 两个编排 Skill。 | Node.js 20+、`claude` 和/或 `codex` CLI、`npm install` |
| [`agy-pulse/`](./agy-pulse) | **agy-pulse** | 防静默进度提醒插件：带右侧边栏控制面板（Sidecar UI），一键开关、阈值调节与静默状态监测，防止深思考模型在长工具链中长时间静默。 | 零外部依赖（Node.js 标准库） |
| [`agy-reveal/`](./agy-reveal) | **agy-reveal** | 本机文件快速定位插件：右侧边栏实时提取当前对话中 AGY 提到的本机文件，支持右键在资源管理器中定位并选中、默认打开、复制路径与剪贴板一键定位。 | 零外部依赖（Node.js 标准库） |
| [`taskbar-flash/`](./taskbar-flash) | **Taskbar Flash** | Windows 专用：Antigravity 窗口在后台/最小化时，Agent 任务完成（`Stop` Hook）后让任务栏图标橙色闪烁，直到切回窗口；自动跳过用户取消、仍有后台任务等情况。 | 仅 Windows（自带编译好的 `flash-taskbar.exe`，可用 `csc.exe` 重新编译） |

---

## 快速安装

先将本仓库克隆到本地任意目录，再将需要的插件子目录复制到 Antigravity 全局插件目录 `~/.gemini/config/plugins/`：

### Windows (PowerShell)

```powershell
# 1. 克隆仓库
git clone https://github.com/wdnmd123-zzz/agy-plugin.git

# 2. 按需安装 agy-Claude/Codex（双引擎）
Copy-Item -Recurse -Force ".\agy-plugin\agy-claude-codex" "$env:USERPROFILE\.gemini\config\plugins\agy-claude-codex"
Set-Location "$env:USERPROFILE\.gemini\config\plugins\agy-claude-codex"
npm install --omit=dev

# 3. 按需安装 agy-pulse（零依赖，复制即生效）
Copy-Item -Recurse -Force ".\agy-plugin\agy-pulse" "$env:USERPROFILE\.gemini\config\plugins\agy-pulse"

# 4. 按需安装 agy-reveal（零依赖，复制即生效）
Copy-Item -Recurse -Force ".\agy-plugin\agy-reveal" "$env:USERPROFILE\.gemini\config\plugins\agy-reveal"

# 5. 按需安装 taskbar-flash（仅 Windows，复制即生效）
Copy-Item -Recurse -Force ".\agy-plugin\taskbar-flash" "$env:USERPROFILE\.gemini\config\plugins\taskbar-flash"
```

### macOS / Linux

```bash
# 1. 克隆仓库
git clone https://github.com/wdnmd123-zzz/agy-plugin.git

# 2. 按需安装 agy-Claude/Codex（双引擎）
cp -R ./agy-plugin/agy-claude-codex ~/.gemini/config/plugins/agy-claude-codex
cd ~/.gemini/config/plugins/agy-claude-codex && npm install --omit=dev

# 3. 按需安装 agy-pulse
cp -R ./agy-plugin/agy-pulse ~/.gemini/config/plugins/agy-pulse

# 4. 按需安装 agy-reveal
cp -R ./agy-plugin/agy-reveal ~/.gemini/config/plugins/agy-reveal
```

安装完成后无需重启 Antigravity，新插件会自动被发现；详情见各子目录 README：
- [agy-Claude/Codex 使用说明](./agy-claude-codex/README.md)
- [agy-pulse 使用说明](./agy-pulse/README.md)
- [agy-reveal 使用说明](./agy-reveal/README.md)
- [taskbar-flash 使用说明](./taskbar-flash/README.md)

## License

[MIT](./LICENSE)
