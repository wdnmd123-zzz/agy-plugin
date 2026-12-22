---
name: account-hub
description: >-
  合规查看 Antigravity 当前账号实时配额、对比两个账号的纯元数据用量快照与重置倒计时，
  并通过官方 agy CLI 引导安全登出与重新登录切换账号。
---

# 账号用量与切换助手（合规版）

当用户询问 Antigravity 账号用量、配额重置倒计时、双账号对比或切换账号时，使用本插件提供的 `agy-account-hub_hub` MCP 工具。

## 可用工具

1. `open_account_hub`：在侧边栏/内联打开可视化双账号看板（支持传入 `{ refresh: true, slotId }`；从入口启动时参数为空 `{}`，默认刷新当前用量）。
2. `check_usage`：调用官方 `agy login --status` 与 `agy usage --json` 获取当前已登录账号实时用量，并可将其纯元数据快照保存到指定/当前活跃槽位（`slot-a` 或 `slot-b`）。
3. `get_account_snapshots`：快速读取两个槽位保存的用量快照、实时重置倒计时及切换流程状态。
4. `update_account_slot`：更新槽位的备注名（`label`）、账号邮箱提示（`accountHint`）、备忘（`note`）、当前活跃标记（`setActive`）或清除快照（`clearSnapshot`）。
5. `start_official_switch`：执行官方 `agy logout` → `agy login` 引导用户重新完成 Google OAuth 登录并自动拉取新账号实时用量。
   - **安全要求**：必须先获得用户明确确认，再传入 `confirmLogout: true`；若未传或为 `false`，该工具会安全拒绝登出并返回确认提示。
6. `poll_switch_status`：查询当前官方切换流程进度（登出中、等待浏览器登录、刷新用量、已完成/失败/已取消）。
7. `cancel_official_switch`：取消正在等待浏览器授权的 `agy login` 进程。

## 合规边界（必须遵守）

- 仅通过官方公开的 `agy` CLI 命令（`agy --version`、`agy login --status`、`agy usage --json`、`agy logout`、`agy login [--no-browser]`）交互。
- **绝不**读取、复制、备份或替换 Windows 凭据管理器、OAuth Token 或 `~/.gemini/config/config.json`。
- **绝不**实现自动 429 故障转移或自动轮换账号绕过配额限制；多账号切换仅用于合法的人工切换场景（如个人号与工作/Workspace 号分离）。
- 若检测到本机未安装 `agy` CLI（`cli.installed === false`），请直接提示用户官方 Windows PowerShell 安装命令：
  ```powershell
  irm https://antigravity.google/cli/install.ps1 | iex
  ```
  安装后（需 `v1.5.22+`）点击面板上的「重新检测 CLI」即可启用实时查询与官方切换。
