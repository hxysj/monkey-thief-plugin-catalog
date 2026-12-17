# 流量观测

查看本机连接和网卡流量，编辑代理服务器与应用分流规则。

在插件目录执行 `npm ci` 安装锁定依赖，`npm run dev` 启动前端，`npm run build` 编译插件。
本地通信 SDK 位于 src/sdk，运行时需由 AI-Manager 加载。
权限声明见 plugin.json。
使用 Rust 工具链构建 backend，运行 npm run test:backend 验证。通过标准输入输出交换逐行 JSON。发布时在目录库根执行 npm run package -- --plugin traffic-monitor --version 0.1.0。
