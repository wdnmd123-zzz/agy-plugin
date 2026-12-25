# Chinese Title (chinese-title)

轻量级 Antigravity (AGY) 插件：自动检测非中文对话标题，并在回合结束时引导 Agent 将其改为简洁中文标题（`Stop` Hook + 轻量规则 + UTF-8 安全改名脚本）。

- **零外部依赖**：纯 Python 3 标准库实现（无需 `pip install`），复制即用。
- **低开销精准触发**：仅在正常完成回合（`NO_TOOL_CALL` 且 `fullyIdle`）时读取本地 `annotations/<conversationId>.pbtxt` 顶层 `title` 字段；已是中文标题时零打扰、零额外 Token 消耗。
- **防死循环保护**：每个对话按标题去重，且最多轻推 `2` 次（状态保存在当前对话 `scratch/.cn_title_state.json`）。
- **UTF-8 安全改名**：自带 `scripts/set_title.py`，通过 Antigravity 本地 `ConversationService/UpdateConversation` 接口安全写入中文标题，避免 Windows PowerShell / `curl` 中文编码乱码。

---

## 安装

从 [agy-plugin](https://github.com/wdnmd123-zzz/agy-plugin) 克隆后，将 `chinese-title` 目录复制到 Antigravity 全局插件目录即可自动发现：

### Windows (PowerShell)

```powershell
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
$dst = "$env:USERPROFILE\.gemini\config\plugins\chinese-title"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force ".\agy-plugin\chinese-title\*" $dst
```

### macOS / Linux

```bash
git clone https://github.com/wdnmd123-zzz/agy-plugin.git
mkdir -p ~/.gemini/config/plugins/chinese-title
cp -R ./agy-plugin/chinese-title/. ~/.gemini/config/plugins/chinese-title/
```

> [!NOTE]
> 在 macOS / Linux 上如果系统未将 `python` 软链接到 `python3`，请将已安装目录中 `hooks.json` 里的 `python hooks/check_cn_title.py` 改为 `python3 hooks/check_cn_title.py`。

---

## 工作机制

1. **轻量规则（`rules/AGENTS.md`）**：约束中文标题长度（约 6～16 字，允许保留 `Git`、`CSS`、`API`、`Vue` 等技术简称），明确未收到 `[中文标题]` 提醒时不主动轮询 `GetConversation`。
2. **Stop Hook 检测（`hooks/check_cn_title.py`）**：
   - 解析当前对话的 `annotations/<id>.pbtxt` 顶层 `title`（支持 pbtxt 转义字符还原，不会误匹配嵌套字段）。
   - 若标题不含汉字（或标题为空且用户最后一条输入也不含汉字），且未超过该对话最大提醒次数，返回 `{"decision": "continue", "reason": "[中文标题] ..."}` 并动态附上本机 `scripts/set_title.py` 的绝对路径。
3. **UTF-8 改名脚本（`scripts/set_title.py`）**：读取 Antigravity 注入的环境变量 `ANTIGRAVITY_LS_ADDRESS`、`ANTIGRAVITY_CSRF_TOKEN` 与 `ANTIGRAVITY_CONVERSATION_ID`，以 `application/json; charset=utf-8` 调用 `UpdateConversation` 完成改名。

---

## 手动使用改名脚本

在 Antigravity 会话终端内可直接调用：

```bash
python ~/.gemini/config/plugins/chinese-title/scripts/set_title.py "简洁中文标题"
# 或指定对话 ID
python ~/.gemini/config/plugins/chinese-title/scripts/set_title.py --id <conversation-id> "简洁中文标题"
```

---

## 更新与卸载

- **更新**：在 `agy-plugin` 仓库执行 `git pull`，重新覆盖复制 `chinese-title` 目录即可。
- **卸载**：在 Antigravity 的 Customizations 页面卸载，或直接删除 `~/.gemini/config/plugins/chinese-title` 目录。

## License

[MIT](../LICENSE)
