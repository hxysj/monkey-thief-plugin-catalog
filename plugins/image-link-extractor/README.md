# 图片链接提取

从文本、Markdown、HTML 或 JSON 中提取图片并批量导出。

在插件目录执行 `npm ci` 安装锁定依赖，`npm run dev` 启动前端，`npm run build` 编译插件。
本地通信 SDK 位于 src/sdk，运行时需由 AI-Manager 加载。
权限声明见 plugin.json。
使用 Rust 工具链构建 backend，运行 npm run test:backend 验证。通过标准输入输出交换逐行 JSON。发布时在目录库根执行 npm run package -- --plugin image-link-extractor --version 0.1.0。
