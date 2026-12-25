# 中文对话标题规范

- 所有对话标题统一使用简洁中文（约 6～16 字），概括核心主题；可保留 `Git`、`CSS`、`API`、`Vue` 等必要技术简称或专有名词。
- 通过 `ConversationService/CreateConversation` 新建对话时，必须直接传入中文 `title`。
- 收到 `[中文标题]` Hook 提醒时，立即执行提醒中给出的 `set_title.py` 命令（位于本插件目录 `scripts/set_title.py`，默认安装路径为 `~/.gemini/config/plugins/chinese-title/scripts/set_title.py`）将当前对话标题改为简洁中文，然后简短结束回合（无需冗长解释）。
- 未收到 `[中文标题]` 提醒时，**不要**每轮主动调用 `GetConversation` 或修改标题。
