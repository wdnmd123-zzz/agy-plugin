# agy-pulse

轻量级 Antigravity 插件，带右侧边栏控制面板（Sidecar UI），用于在长工具链任务中防止深思考模型长时间静默不汇报进展。

- **零外部依赖**：纯 Node.js 标准库实现（无需 `npm install`，无需 Python），跨平台兼容 Windows / macOS / Linux。
- **右侧边栏一键开关**：默认关闭，关闭后零注入；开启后下一回合立即生效，无需修改全局 `GEMINI.md` 或 `hooks.json`。
- **Prompt Cache 友好**：只在末尾追加约 30 tokens 的短轻推提示，不破坏历史缓存前缀。
- **可视化阈值与主题**：内置三档预设（标准 `5轮/60s`、宽松 `8轮/120s`、极简 `12轮/180s`），支持自定义轮次、秒数、单段上限、文案以及 **自动 / 深色 / 浅色** 主题切换。
- **实时静默监测**：展示当前会话连续静默轮次、静默时长、本会话及全机累计轻推次数。

---

## 安装

从 [agy-plugin](https://github.com/wdnmd123-zzz/agy-plugin) 克隆后，将 `agy-pulse` 目录复制到 Antigravity 全局插件目录即可自动发现（支持 Antigravity 2.0 / CLI / IDE）：

### Windows (PowerShell)
```powershell
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
Copy-Item -Recurse -Force ".\agy-plugin\agy-pulse" "$env:USERPROFILE\.gemini\config\plugins\agy-pulse"
```

### macOS / Linux
```bash
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
cp -R ./agy-plugin/agy-pulse ~/.gemini/config/plugins/agy-pulse
```

安装完成后，在 Antigravity 右侧边栏插件列表打开 **`agy-pulse`** 即可使用（初始默认关闭，按需点击开关启用）。

---

## 更新与卸载

- **更新**（Sidecar 会自动检测文件变化并热重载）：拉取最新 `agy-plugin` 后覆盖复制 `agy-pulse` 目录即可。
- **卸载**：在 Antigravity 的 Customizations 页面卸载，或直接删除 `~/.gemini/config/plugins/agy-pulse` 目录。

---

## 配置与环境变量

- 侧边栏设置持久化保存在 `~/.gemini/config/agy-pulse/settings.json`（更新或重装插件不会丢失配置）。
- 同样支持通过环境变量临时覆盖阈值：
  - `AGY_SILENT_NUDGE_TURNS`（连续静默轮次，默认 `8`）
  - `AGY_SILENT_NUDGE_SECONDS`（静默等待秒数，默认 `120`）
  - `AGY_SILENT_NUDGE_MAX`（单段静默最多轻推次数，默认 `1`）

---

## 致谢

核心防静默轻推思路参考自 [AGY Harness Hook Tricks - anti-silence-nudge](https://agy-harness-hook-tricks.pages.dev/anti-silence-nudge)。

## License

[MIT](../LICENSE)
