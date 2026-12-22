# 账号用量与切换（agy-account-hub）

合规的 Google Antigravity 双账号用量看板与官方 OAuth 切换助手插件，包含 **MCP App 可视化面板**（支持侧边栏与全局左侧栏入口）和 **对话 Skill**（`account-hub`）。

## 合规承诺

- **零凭据接触**：绝不读取、复制、备份或替换 Windows 凭据管理器、OAuth Token、本地认证数据库或 `~/.gemini/config/config.json`。
- **仅使用官方公开接口**：只调用官方 `agy` CLI 文档化子命令（`agy --version`、`agy login --status`、`agy usage --json`、`agy logout`、`agy login [--no-browser]`）。
- **无自动轮换**：不做 429 自动故障转移或脚本化多账号轮询，仅用于人工主动查看与合法账号切换（如个人号与工作/Workspace 号分离）。
- **仅保存纯元数据**：本地 `${PLUGIN_DATA}/state.json` 只记录槽位标签、用户备注、模型组剩余百分比、重置时间戳与采集时间。

## 前置条件

- **Node.js `>= 20`**（安装插件后需运行 `npm install --omit=dev` 安装运行时依赖；前端界面 `ui/dist/app.html` 已预构建，无需额外打包）。
- 官方 **Antigravity CLI (`agy` `v1.5.22+`)**，用于读取实时配额与触发官方登出/登录：
  - **Windows (PowerShell)**：
    ```powershell
    irm https://antigravity.google/cli/install.ps1 | iex
    ```
  - **macOS / Linux**：
    ```bash
    curl -fsSL https://antigravity.google/cli/install.sh | bash
    ```

安装完成后，在面板点击 **重新检测 CLI** 即可使用。

## 安装

从 [agy-plugin](https://github.com/wdnmd123-zzz/agy-plugin) 克隆后，将 `agy-account-hub` 目录复制到 Antigravity 全局插件目录并安装运行时依赖：

### Windows (PowerShell)

```powershell
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
$dst = "$env:USERPROFILE\.gemini\config\plugins\agy-account-hub"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\agy-plugin\agy-account-hub\*" $dst
Push-Location $dst
npm install --omit=dev
Pop-Location
```

### macOS / Linux

```bash
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
dst="$HOME/.gemini/config/plugins/agy-account-hub"
mkdir -p "$dst"
cp -R ./agy-plugin/agy-account-hub/. "$dst/"
(cd "$dst" && npm install --omit=dev)
```

> [!WARNING]
> 若在外部终端或其他编辑器/工具中安装（非 Antigravity 自身对话内），安装完成后请**完全退出并重启 Antigravity**（切勿仅按 `Ctrl + R` / `Cmd + R` 重载窗口），以确保 MCP 服务 `agy-account-hub_hub` 正常加载。

## 跨平台切换说明

- **Windows**：点击切换后会在独立的可见 PowerShell 终端中执行 `agy logout` → `agy login`（支持 `--no-browser` 显示授权链接并粘贴授权码），避免宿主重启 MCP 进程中断登录流程。
- **macOS / Linux**：回退为直接拉起 `agy logout` → `agy login` 并捕获输出摘要；若启用 `--no-browser` 需要交互式粘贴授权码，建议直接在系统终端执行 `agy logout && agy login --no-browser`。

## 环境变量与数据目录

- `AGY_BIN`（可选）：当 `agy` 不在 `PATH` 或默认安装目录时，手动指定可执行文件路径。
- `AGY_ACCOUNT_HUB_HTML`（可选）：开发调试时覆盖面板 HTML 文件路径。
- 状态数据保存在宿主的 `${PLUGIN_DATA}/state.json`（通过 `--data-dir` 传入），仅保存纯元数据，不包含任何登录凭据。

## 更新与卸载

- **更新**：拉取最新 `agy-plugin` 后覆盖复制 `agy-account-hub` 目录，进入该目录重新执行 `npm install --omit=dev`，并重启 Antigravity（或刷新 MCP Servers）。
- **卸载**：在 Antigravity 的 Customizations 页面卸载，或删除 `~/.gemini/config/plugins/agy-account-hub` 目录。

## 功能概览

1. **当前账号实时用量**：调用 `agy usage --json` 展示各模型组（Gemini / 第三方模型等）的 5 小时与周配额进度条及重置时间（Workspace / Team / PAYG 账号展示文本摘要）。
2. **另一账号快照与实时重置倒计时**：对比另一槽位的上次采集快照，按当前时间每 15 秒刷新倒计时；已超过重置时间的窗口会自动标注「预计已重置」。
3. **引导式官方切换**：点击非活跃槽位的「切换至此账号（官方 OAuth）」并二次确认后，执行 `agy logout` → `agy login`（可选 `--no-browser` 显示官方登录链接），登录完成后自动拉取新账号实时用量并更新快照。
   > 由于 Antigravity App / CLI / IDE 共享同一本地登录态，切换完成后如桌面端未即时刷新，请刷新界面或重启桌面端，或在 `Settings > Account` 中确认。

## 打开方式

- 在侧边栏右上角 **`+`** 菜单中选择 **账号用量与切换**；
- 或在左侧全局栏打开 **账号用量与切换**；
- 或在对话中直接说：「打开账号用量与切换面板」或「查看当前 Antigravity 账号实时用量」。

## 二次开发与测试

```bash
npm install        # 安装开发依赖（esbuild）
npm run build:ui   # 重新打包单文件 ui/dist/app.html
npm test           # 运行冒烟与 MCP E2E 测试（不触发真实登出）
```

## License

[MIT](../LICENSE)
