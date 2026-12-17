# Git 管理

版本以 plugin.json 为准。该插件用于管理用户添加的 Git 仓库、分支、提交、工作树与归档。

在当前目录执行 npm ci、npm run build 和 npm run test:backend。仓库列表存入插件隔离存储，归档及检查缓存写入 MT_PLUGIN_DATA_DIR/workspace/git-tool，插件自行维护全部业务数据。添加仓库时填写本地绝对路径。

原基座的仓库列表与旧归档不会自动导入。
