# Figma 桥接面板（agy-figma-bridge）

专为 **Figma 本地 MCP 桥接**（[`figma-developer-mcp`](https://github.com/GLips/Figma-Context-MCP) / Framelink）打造的 Antigravity 右侧可视化面板插件，包含 **MCP App 可视化面板**（侧边栏 + 全局左侧栏入口）和 **对话 Skill**（`figma-bridge`）。

## 功能概览

1. **总览与状态**：一屏查看 `figma-developer-mcp` 启用状态、版本号、Token 脱敏状态与有效期备忘、输出格式及缓存工具 Schema。
2. **全面联调检测**：一键并行检测 Figma REST API（无书签时自动调用 `/v1/me` 验证 Token，有书签时校验文件访问权限）与本地 `figma-developer-mcp` stdio 握手。
3. **设计稿浏览器**：粘贴任意 Figma 链接或 File Key，解析并收藏为书签，浏览页面与顶层画板列表、搜索过滤、预览内联 PNG 缩略图，并一键「让 AI 还原此画板」或「挂载上下文」。
4. **Figma 配置与备份**：安全填写/测试 `FIGMA_API_KEY`（默认脱敏）、切换 `--format`（`tree`/`yaml`/`json`）、配置 `--image-dir` / `--proxy` / `--no-telemetry` / `--skip-image-downloads`，支持一键暂停/恢复、自动备份与历史备份还原。
5. **诊断与路径**：快捷复制或打开全局 `mcp_config.json`、缓存目录与备份目录，一键触发 Antigravity 重载或发送脱敏诊断摘要。

## 前置条件

- **Node.js `>= 20`**（本插件服务端与前端均已预打包为自包含产物，**复制即用，无需 `npm install`**）。
- **Figma Personal Access Token（只读即可）**：前往 Figma → `Settings` → `Security` → `Personal access tokens` 生成，建议勾选 `file_content:read`（以及如需预览/下载资源可按需勾选其他只读权限）。
- **本地 `figma-developer-mcp` 服务**（在面板中可视管理与联调；如已在别处安装，直接填其 `dist/bin.js` 路径即可）。

## 在新电脑上安装

### 1. 安装插件本体（零依赖，复制即用）

**Windows (PowerShell)**

```powershell
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
$dst = "$env:USERPROFILE\.gemini\config\plugins\agy-figma-bridge"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Get-ChildItem -Path $dst -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
Copy-Item -Recurse -Force ".\agy-plugin\agy-figma-bridge\*" $dst
```

**macOS / Linux**

```bash
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
dst="$HOME/.gemini/config/plugins/agy-figma-bridge"
mkdir -p "$dst"
rm -rf "$dst"/*
cp -R ./agy-plugin/agy-figma-bridge/. "$dst/"
```

### 2. 安装本地 `figma-developer-mcp`（推荐单独目录）

**Windows (PowerShell)**

```powershell
$mcpDir = "$env:USERPROFILE\tools\figma-mcp"
New-Item -ItemType Directory -Force -Path $mcpDir | Out-Null
Push-Location $mcpDir
npm init -y
npm install figma-developer-mcp
Pop-Location
Write-Host "dist/bin.js 路径：$mcpDir\node_modules\figma-developer-mcp\dist\bin.js"
```

**macOS / Linux**

```bash
mcp_dir="$HOME/tools/figma-mcp"
mkdir -p "$mcp_dir"
(cd "$mcp_dir" && npm init -y && npm install figma-developer-mcp)
echo "dist/bin.js 路径：$mcp_dir/node_modules/figma-developer-mcp/dist/bin.js"
```

### 3. 重启 Antigravity 并在面板完成首次配置

> [!WARNING]
> 安装或覆盖插件后，请**完全退出并重启 Antigravity**（切勿仅按 `Ctrl + R` / `Cmd + R` 重载窗口），确保 MCP 服务 `agy-figma-bridge_bridge` 正常加载。

重启后按以下 3 步启用：
1. 在侧边栏右上角 **`+`** 菜单或左侧全局栏打开 **Figma 桥接面板**（也可在对话中说「打开 Figma 桥接面板」）。
2. 切换到 **「Figma 配置」** 页签：
   - 填入上一步输出的 `dist/bin.js` 绝对路径；
   - 填入你的 Figma Personal Access Token（`figd_...`），点击 **测试 Token** 校验连通性；
   - 按需填写图片保存目录 `--image-dir` 与 HTTP 代理 `--proxy`；
   - 点击 **保存并自动备份**，再点击右上角 **↻ 重载**（或在 Antigravity `… → MCP Servers` 刷新）。
3. 切换到 **「设计稿浏览器」**，粘贴你的 Figma 设计稿链接并点击 **解析并加载**，即可浏览画板、预览缩略图并一键交给 AI 还原代码。

## 安全与数据说明

- **Token 脱敏**：插件对话与只读工具返回值绝不输出明文 `FIGMA_API_KEY`，仅在面板内受控查看与编辑。
- **保留其他 MCP 服务**：保存、暂停、恢复或回滚时，仅读写 `~/.gemini/config/mcp_config.json` 中的 `figma-developer-mcp` 字段，不会改动你已有的其他 MCP 服务器，且每次写入前会自动备份。
- **本地数据目录**：书签、Token 有效期备忘、最近联调结果与配置备份均保存在宿主 `${PLUGIN_DATA}`（通过 `--data-dir` 传入）。

## 环境变量（可选）

- `AGY_FIGMA_BRIDGE_CONFIG_PATH`：覆盖默认的 `~/.gemini/config/mcp_config.json` 路径（用于测试或自定义配置位置）。
- `AGY_FIGMA_BRIDGE_HTML`：开发调试时覆盖面板 HTML 文件路径。

## 更新与卸载

- **更新**：拉取最新 `agy-plugin` 后覆盖复制 `agy-figma-bridge` 目录，然后完全重启 Antigravity。
- **卸载**：在 Antigravity 的 Customizations 页面卸载，或删除 `~/.gemini/config/plugins/agy-figma-bridge` 目录。

## 二次开发与测试

```bash
npm install     # 安装构建与测试依赖
npm run build   # 重新打包 server/index.mjs 与 ui/dist/app.html
npm test        # 运行隔离环境冒烟测试（不依赖真实 Token 或网络）
```

> 若希望把构建依赖放在自定义目录，可通过环境变量 `BUILD_NODE_MODULES=/path/to/node_modules npm run build` 指定。

## License

[MIT](../LICENSE)
