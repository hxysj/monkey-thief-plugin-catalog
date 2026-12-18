# 图片工作台

使用 Codex 官方账号通过 Web 或 Codex 生成与编辑图片，管理本地任务、提示词库与 ZIP 导出。

- 任务、输入输出图片和提示词库保存在 `MT_PLUGIN_DATA_DIR/image-workbench`，安装目录只存放程序资源。
- 官方账号列表与 OAuth 续期通过基座受控权限 `codex.accounts` 在进程间通信中获取，凭据不进入前端。
- 已移除 Koofr 云同步依赖，仅保留本地任务包导入/导出与图片 ZIP 导出。
- 整个插件源码由 `monkey-thief-plugin-catalog` 项目统一维护，发布版本以 `plugin.json` 为准。
