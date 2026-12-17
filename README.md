# Monkey Thief Plugin Catalog

这个仓库保存 Monkey Thief 可选插件的源代码，并在推送插件版本标签时自动打包并创建 GitHub Release。

## 独立开发

在 plugins 下选择单个项目执行 npm ci 和 npm run dev。npm run build:ui 只编译页面，npm run build 同时构建该插件声明的 Rust 后端。每个项目使用自己的 package-lock.json、Vite 配置、src/sdk 和 .gitignore，可复制到仓库外单独构建。

- 纯前端插件包括 coordinate-overlay、string-diff 和 json-agent。JSON 编辑器通过宿主调用 AI，密钥留在宿主。
- codex-pets、image-link-extractor、input-share、network-quality、port-monitor、traffic-monitor 各自维护 backend、Cargo.lock 和入口协议。发布使用 Windows runner。
- 插件后端使用标准输入输出逐行交换 JSON。请求携带 id、method 和 payload。响应携带同一 id、ok 和 result 或 error。主动事件携带 event 和 payload。日志写入 stderr。
- 新数据使用 MT_PLUGIN_DATA_DIR。宠物与流量观测沿用原工作区及数据库。原生程序与宿主拥有相同的操作系统用户权限，只安装可信来源的插件。
- 更新 SDK 时同步相应插件的 src/sdk，按插件分别构建验证。迁移后的插件和支持 backend.process 的宿主需配套升级。

## 发布插件

修改插件代码和 `plugins/<plugin-id>/plugin.json` 中的版本号，并将提交推送到 GitHub。

### 在 GitHub 网页发布

1. 打开仓库的 **Actions → 发布 Monkey Thief 插件 → Run workflow**。
2. 选择包含要发布的代码的分支，例如 `main`。
3. 输入 `plugins/string-diff/v0.1.0`，点击 **Run workflow**。标签不存在时，工作流会在打包成功后为所选提交创建标签及 Release。标签已存在时，工作流会构建该标签对应的提交。

### 从命令行发布

```powershell
git add plugins/string-diff
git commit -m "release string-diff 0.1.1"
git push origin main
git tag plugins/string-diff/v0.1.1
git push origin plugins/string-diff/v0.1.1
```

标签格式如下：

```text
plugins/<plugin-id>/v<semver>
```

例如：

```text
plugins/string-diff/v0.1.1
plugins/image-link-extractor/v0.2.0
```

GitHub Actions 会执行以下步骤：

1. 从标签解析插件 ID 和版本。
2. 校验插件清单、版本号和入口文件。
3. 将当前插件目录打包为 ZIP。
4. 生成 SHA-256 校验文件。
5. 创建对应标签的 GitHub Release。
6. 将 ZIP、SHA-256 文件和本次插件的 `catalog.json` 上传到 Release。仓库根目录的 `catalog.json` 用于列出源码中的插件版本。

Release 资产名称如下：

```text
monkey-thief-plugin-string-diff-0.1.1.zip
monkey-thief-plugin-string-diff-0.1.1.zip.sha256
catalog.json
```

## 本地校验和打包

```powershell
npm ci
node scripts/validate-plugin.mjs --plugin string-diff --version 0.1.0
node scripts/package-plugin.mjs --plugin string-diff --version 0.1.0 --out dist
node scripts/generate-catalog.mjs --plugin string-diff --out dist/catalog.json
```

## 插件清单

插件清单需要声明以下信息：

- 唯一 ID
- 显示名称和描述
- 插件版本
- 主程序 API 版本
- 最低 Monkey Thief 版本
- UI 源码入口
- 所需权限

## 插件项目的源码与版本管理

monkey-thief-plugin-catalog 项目统一使用一个 Git 仓库管理所有插件源码。每个插件的 plugin.json.version 独立维护。在 main 分支推送清单版本变化后，工作流仅触发相应插件的打包发布。修改源码但未提高版本号时不会自动发布。新插件首次发布也会触发。package.json 和 Cargo.toml 的版本应与清单保持一致。

Git 管理插件业务位于 plugins/git/backend，仓库列表、分支及贮藏归档均由插件私有数据目录维护。
