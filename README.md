# agy-plugin

自研的 **Antigravity (AGY)** 插件合集，按独立子目录组织，可按需单独安装或整库克隆。

## 插件列表

| 插件目录 | 名称 | 说明 | 依赖 |
| :--- | :--- | :--- | :--- |
| [`agy-claude/`](./agy-claude) | **agy-claude** | Antigravity 规划验收 + 本机 Claude Code 执行协作插件：内置类 VS Code 侧边栏 UI（模型/5 档思考强度/权限模式选择、实时思考与工具调用流、停止与续聊）+ `useClaude` 编排 Skill。 | Node.js 20+、`claude` CLI、`npm install` |
| [`agy-pulse/`](./agy-pulse) | **agy-pulse** | 防静默进度提醒插件：带右侧边栏控制面板（Sidecar UI），一键开关、阈值调节、主题切换与静默状态监测，防止深思考模型在长工具链中长时间静默。 | 零外部依赖（Node.js 标准库） |

---

## 快速安装

先将本仓库克隆到本地任意目录，再将需要的插件子目录复制到 Antigravity 全局插件目录 `~/.gemini/config/plugins/`：

### Windows (PowerShell)

```powershell
# 1. 克隆仓库
git clone https://github.com/wdnmd123-zzz/agy-plugin.git

# 2. 按需安装 agy-claude
Copy-Item -Recurse -Force ".\agy-plugin\agy-claude" "$env:USERPROFILE\.gemini\config\plugins\agy-claude"
Set-Location "$env:USERPROFILE\.gemini\config\plugins\agy-claude"
npm install --omit=dev

# 3. 按需安装 agy-pulse（零依赖，复制即生效）
Copy-Item -Recurse -Force ".\agy-plugin\agy-pulse" "$env:USERPROFILE\.gemini\config\plugins\agy-pulse"
```

### macOS / Linux

```bash
# 1. 克隆仓库
git clone https://github.com/wdnmd123-zzz/agy-plugin.git

# 2. 按需安装 agy-claude
cp -R ./agy-plugin/agy-claude ~/.gemini/config/plugins/agy-claude
cd ~/.gemini/config/plugins/agy-claude && npm install --omit=dev

# 3. 按需安装 agy-pulse
cp -R ./agy-plugin/agy-pulse ~/.gemini/config/plugins/agy-pulse
```

安装完成后无需重启 Antigravity，新插件会自动被发现；详情见各子目录 README：
- [agy-claude 使用说明](./agy-claude/README.md)
- [agy-pulse 使用说明](./agy-pulse/README.md)

## License

[MIT](./LICENSE)
