# 智枢（Zhishu）

通过浏览器扩展连接多个网页 AI（ChatGPT、Claude、Gemini、Grok、DeepSeek、豆包、Kimi、千问），支持集贤院并行提问对比、政事堂多席位协同议事、通政司扩展连接管理与史馆档案回溯。

## 独立架构

- 前端：`src/`（Vue 3 + Element Plus + Micromark）
- 浏览器扩展：`assets/zhishu-extension/`（源码位于 `adapter-source/`）
- 独立后端：`backend/`（Rust `zhishu-service`，同时承担插件 Sidecar 与 Chrome Native Messaging Host 中继）
