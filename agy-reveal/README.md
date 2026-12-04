# agy-reveal

轻量级 Antigravity 插件，带右侧边栏文件面板（Sidecar UI），让你对 AGY 对话中提到的本机文件随时**右键在资源管理器中定位并选中**。

- **零外部依赖**：纯 Node.js 标准库实现（无需 `npm install`），跨平台支持 Windows（资源管理器 `/select`）/ macOS（Finder `-R`）/ Linux（FileManager1 / `xdg-open`）。
- **自动提取当前对话文件**：实时解析当前会话的 `transcript.jsonl`，兼容中文 URL 编码（`%E6%96%87...`）、带 `#L10-L20` 行号的 `file://` 链接，以及回复正文里的 Windows/POSIX 本机路径。
- **自定义右键菜单**：在列表任意文件上**右键**即可：
  - 在资源管理器中显示（并自动高亮选中该文件）
  - 打开所在文件夹（文件已删除时仍可直达父目录）
  - 用默认程序打开
  - 复制完整路径 / 所在文件夹路径 / 文件名 / `file://` 链接
- **回复文件 / 工具读写切换**：默认展示「回复文件」，可一键切换到「工具读写」（带 `写 / 改 / 读` 标记）或「全部」。
- **剪贴板一键定位**：在主聊天区右键复制 `file://` 链接或 `Ctrl+C` 复制任意路径后，点击面板右上角 **「定位剪贴板」**（或在面板内直接按 `Ctrl+V` / 粘贴到搜索框回车），立即在资源管理器中打开并选中。

---

## 安装

将 `agy-reveal` 目录复制到 Antigravity 全局插件目录即可自动发现：

### Windows (PowerShell)
```powershell
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
Copy-Item -Recurse -Force ".\agy-plugin\agy-reveal" "$env:USERPROFILE\.gemini\config\plugins\agy-reveal"
```

### macOS / Linux
```bash
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
cp -R ./agy-plugin/agy-reveal ~/.gemini/config/plugins/agy-reveal
```

安装完成后，在 Antigravity 右侧边栏的 `+` 面板列表打开 **`agy-reveal`** 即可使用（若 Sidecar 未自动启动，可在 **Customizations** 页面确认 `agy-reveal` 已启用）。

---

## 更新与卸载

- **更新**：拉取最新仓库后覆盖复制 `agy-reveal` 目录即可（Sidecar 会检测文件变更自动重载）。
- **卸载**：在 Antigravity 的 Customizations 页面卸载，或直接删除 `~/.gemini/config/plugins/agy-reveal` 目录。

## License

[MIT](../LICENSE)
