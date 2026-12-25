# agy-plugin

**Antigravity (AGY)** 插件合集，按独立子目录组织。克隆一次即可在任意新电脑上**按需单个安装**或**一键全部安装**。

## 插件列表

| 插件目录 | 名称 | 说明 | 运行依赖 |
| :--- | :--- | :--- | :--- |
| [`agy-account-hub/`](./agy-account-hub) | **账号用量与切换** | 合规的 Antigravity 双账号用量看板与官方 OAuth 切换助手：调用官方 `agy` CLI 查看实时配额、保存另一账号纯元数据快照与重置倒计时，并一键引导官方登出与重新登录（附 `account-hub` Skill）。 | Node.js `20+`、官方 `agy` CLI（`v1.5.22+`）、需 `npm install --omit=dev` |
| [`agy-claude-codex/`](./agy-claude-codex) | **agy-Claude/Codex** | Antigravity 规划验收 + 本机 Claude Code / OpenAI Codex **双引擎**执行协作插件：同一侧边栏面板一键切换引擎，两套模型、思考/推理强度与权限模式独立保存；内置实时思考与工具调用流、停止与续聊（附 `useClaude` / `useCodex` Skill）。 | Node.js `20+`、`claude` 和/或 `codex` CLI（**零运行时依赖，复制即用**） |
| [`agy-figma-bridge/`](./agy-figma-bridge) | **Figma 桥接面板** | 专为 Figma 本地 MCP 桥接（`figma-developer-mcp`）打造的右侧可视化面板：实时检测 API 与 stdio 握手、浏览设计稿页面与画板树、预览缩略图、一键发送画板给 AI 还原代码，以及安全配置 Token / 格式 / 图片目录（附 `figma-bridge` Skill）。 | Node.js `20+`、Figma 只读 Token + 本地 `figma-developer-mcp`（**零运行时依赖，复制即用**） |
| [`agy-pulse/`](./agy-pulse) | **agy-pulse** | 防静默进度提醒插件：带右侧边栏控制面板（Sidecar UI），一键开关、阈值调节与静默状态监测，防止深思考模型在长工具链中长时间静默。 | Node.js 标准库（**零依赖，复制即用**） |
| [`chinese-title/`](./chinese-title) | **Chinese Title** | 自动检测非中文对话标题并在回合结束时引导改为简洁中文标题（`Stop` Hook + 轻量规则 + UTF-8 安全改名脚本），防止英文标题与终端乱码。 | Python 3 标准库（**零依赖，复制即用**） |
| [`quota-auto-resume/`](./quota-auto-resume) | **额度自动续聊** | 监听因模型额度耗尽或限流暂停的主对话，后台监测配额池恢复后自动通过官方 `agentapi` 发送续聊指令并继续工作（带 Sidecar 控制面板与队列管理）。 | Node.js 标准库，推荐 `22.5+`（**零依赖，复制即用**） |
| [`taskbar-flash/`](./taskbar-flash) | **Taskbar Flash** | Windows 专用：Antigravity 窗口在后台/最小化时，Agent 任务完成（`Stop` Hook）后让任务栏图标橙色闪烁，直到切回窗口；自动跳过用户取消、仍有后台任务等情况。 | 仅 Windows（自带 `flash-taskbar.exe`，复制即用） |

---

## 环境准备（新电脑必看）

1. 已安装 **Antigravity**（任意新电脑首次使用默认插件目录为 `~/.gemini/config/plugins/`）。
2. 已安装 **Git** 与 **Node.js `>= 20`**（`quota-auto-resume` 推荐 `22.5+` 以启用本地数据库兜底扫描）。
3. 克隆仓库到任意目录：
   ```bash
   git clone https://github.com/wdnmd123-zzz/agy-plugin.git
   cd agy-plugin
   ```

> 以下所有命令默认在 `agy-plugin` 仓库根目录执行。

---

## 快速安装

### 方式一：一键安装全部插件

#### Windows (PowerShell)

```powershell
$pluginsRoot = "$env:USERPROFILE\.gemini\config\plugins"
New-Item -ItemType Directory -Force -Path $pluginsRoot | Out-Null

$names = @(
  "agy-account-hub",
  "agy-claude-codex",
  "agy-figma-bridge",
  "agy-pulse",
  "chinese-title",
  "quota-auto-resume",
  "taskbar-flash"
)

foreach ($name in $names) {
  $dst = Join-Path $pluginsRoot $name
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Get-ChildItem -Path $dst -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
  Copy-Item -Recurse -Force ".\$name\*" $dst
}

# 仅 agy-account-hub 需要安装运行时依赖
Push-Location (Join-Path $pluginsRoot "agy-account-hub")
npm install --omit=dev
Pop-Location
```

#### macOS / Linux

```bash
plugins_root="$HOME/.gemini/config/plugins"
mkdir -p "$plugins_root"

# taskbar-flash 仅支持 Windows，这里自动跳过
for name in agy-account-hub agy-claude-codex agy-figma-bridge agy-pulse chinese-title quota-auto-resume; do
  dst="$plugins_root/$name"
  mkdir -p "$dst"
  rm -rf "$dst"/*
  cp -R "./$name/." "$dst/"
done

# 仅 agy-account-hub 需要安装运行时依赖
(cd "$plugins_root/agy-account-hub" && npm install --omit=dev)
```

---

### 方式二：按需安装单个插件

#### Windows (PowerShell)

```powershell
$pluginsRoot = "$env:USERPROFILE\.gemini\config\plugins"

# 1. agy-account-hub（需 npm install --omit=dev 与官方 agy CLI）
$dst = "$pluginsRoot\agy-account-hub"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\agy-account-hub\*" $dst
Push-Location $dst; npm install --omit=dev; Pop-Location

# 2. agy-claude-codex（零依赖，复制即用；需本机 claude 和/或 codex CLI）
$dst = "$pluginsRoot\agy-claude-codex"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Get-ChildItem -Path $dst -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
Copy-Item -Recurse -Force ".\agy-claude-codex\*" $dst

# 3. agy-figma-bridge（零依赖，复制即用；需另装 figma-developer-mcp 并填 Token）
$dst = "$pluginsRoot\agy-figma-bridge"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Get-ChildItem -Path $dst -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
Copy-Item -Recurse -Force ".\agy-figma-bridge\*" $dst

# 4. agy-pulse（零依赖，复制即用）
$dst = "$pluginsRoot\agy-pulse"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\agy-pulse\*" $dst

# 5. chinese-title（零依赖，复制即用；需本机 Python 3）
$dst = "$pluginsRoot\chinese-title"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\chinese-title\*" $dst

# 6. quota-auto-resume（零依赖，复制即用）
$dst = "$pluginsRoot\quota-auto-resume"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\quota-auto-resume\*" $dst

# 7. taskbar-flash（仅 Windows，复制即用）
$dst = "$pluginsRoot\taskbar-flash"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\taskbar-flash\*" $dst
```

#### macOS / Linux

```bash
plugins_root="$HOME/.gemini/config/plugins"

# 1. agy-account-hub（需 npm install --omit=dev 与官方 agy CLI）
mkdir -p "$plugins_root/agy-account-hub"
cp -R ./agy-account-hub/. "$plugins_root/agy-account-hub/"
(cd "$plugins_root/agy-account-hub" && npm install --omit=dev)

# 2. agy-claude-codex（零依赖，复制即用；需本机 claude 和/或 codex CLI）
mkdir -p "$plugins_root/agy-claude-codex"
rm -rf "$plugins_root/agy-claude-codex"/*
cp -R ./agy-claude-codex/. "$plugins_root/agy-claude-codex/"

# 3. agy-figma-bridge（零依赖，复制即用；需另装 figma-developer-mcp 并填 Token）
mkdir -p "$plugins_root/agy-figma-bridge"
rm -rf "$plugins_root/agy-figma-bridge"/*
cp -R ./agy-figma-bridge/. "$plugins_root/agy-figma-bridge/"

# 4. agy-pulse（零依赖，复制即用）
mkdir -p "$plugins_root/agy-pulse"
cp -R ./agy-pulse/. "$plugins_root/agy-pulse/"

# 5. chinese-title（零依赖，复制即用；需本机 Python 3）
mkdir -p "$plugins_root/chinese-title"
cp -R ./chinese-title/. "$plugins_root/chinese-title/"

# 6. quota-auto-resume（零依赖，复制即用）
mkdir -p "$plugins_root/quota-auto-resume"
cp -R ./quota-auto-resume/. "$plugins_root/quota-auto-resume/"
```

---

## 生效、更新与卸载

> [!WARNING]
> **关于 MCP 插件（`agy-account-hub`、`agy-claude-codex`、`agy-figma-bridge`）的生效方式**
> - **外部终端 / 其他工具安装**：文件复制完成后**必须完全退出并重启 Antigravity**。切勿仅按 `Ctrl + R` / `Cmd + R` 重载窗口，否则插件虽在「已安装」可见，但 MCP 标签页会一直 `Starting...` 转圈、右侧面板不会出现。
> - **在 Antigravity 自身对话内安装 `agy-claude-codex`**：请按 [agy-Claude/Codex 安装指引](./agy-claude-codex/README.md#安装) 执行，仅当自动调用 `RefreshMcpServers` 并输出 `HOT_RELOAD_OK` 时，才可免重启。

- **更新插件**：在仓库目录执行 `git pull`，重新覆盖复制对应插件目录（`agy-account-hub` 需再执行一次 `npm install --omit=dev`），然后完全重启 Antigravity。
- **卸载插件**：在 Antigravity 的 Customizations 页面卸载，或直接删除 `~/.gemini/config/plugins/<插件目录>`。
- **跨机注意事项**：所有插件均不内置个人 Token、账号凭据或私人设计稿链接；安装到新电脑后，按各插件说明完成首次配置即可（如 `agy-figma-bridge` 填入自己的 Figma Token 与 `figma-developer-mcp` 入口路径，`agy-account-hub` 安装官方 `agy` CLI）。

---

## 各插件详细文档

- [账号用量与切换（agy-account-hub）使用说明](./agy-account-hub/README.md)
- [agy-Claude/Codex 使用说明](./agy-claude-codex/README.md)
- [Figma 桥接面板（agy-figma-bridge）使用说明](./agy-figma-bridge/README.md) — 含本地 `figma-developer-mcp` 安装与首次配置步骤
- [agy-pulse 使用说明](./agy-pulse/README.md)
- [Chinese Title（chinese-title）使用说明](./chinese-title/README.md)
- [额度自动续聊（quota-auto-resume）使用说明](./quota-auto-resume/README.md)
- [Taskbar Flash（taskbar-flash）使用说明](./taskbar-flash/README.md)

## License

[MIT](./LICENSE)
