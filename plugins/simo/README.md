# SIMO 浏览器助手

通过 Chrome 扩展与独立后端提供网页侧栏问答、元素点选与自动化能力。

## 独立架构

- 前端：`src/`（Vue 3 + Element Plus）
- 扩展与技能资产：`assets/simo-extension/`、`assets/simo-browser-control/`
- 独立后端：`backend/`（Rust `simo-service`，同时承担插件 Sidecar 与 Chrome Native Messaging Host 中继）
