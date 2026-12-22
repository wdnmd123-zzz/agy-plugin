---
name: figma-bridge
description: 打开并操作专门服务于 Figma 本地 MCP 桥接的右侧可视化面板，查看连接与 Token 状态、浏览设计稿页面/画板树、预览缩略图并配置 figma-developer-mcp 参数。
---

# Figma 桥接面板 (agy-figma-bridge)

## 使用时机
- 用户想可视化查看 Figma MCP 桥接状态、设计稿页面与画板列表、预览缩略图，或调整 Token/输出格式/图片目录时，调用 `open_figma_bridge`。
- 用户仅需快速了解 Figma 桥接状态（只读脱敏）时，调用 `get_figma_bridge_status`。

## 安全准则
- 绝不在对话或工具文本返回中输出明文 `FIGMA_API_KEY`（`figd_...`）；涉及查看或替换 Token 请引导用户在右侧面板「Figma 配置」页签完成。
- 涉及读取设计稿结构、缩略图预览、连通性检测及修改配置的工具均为应用专属（`visibility: ["app"]`），仅由右侧面板调用。
