# Monkey Thief Plugin Catalog

这个仓库保存 Monkey Thief 可选插件的源代码，并在推送插件版本标签时自动打包并创建 GitHub Release。

## 仓库结构

```text
plugins/
├─ string-diff/
│  ├─ plugin.json
│  └─ src/
├─ image-link-extractor/
│  ├─ plugin.json
│  └─ src/
└─ coordinate-overlay/
   ├─ plugin.json
   └─ src/

scripts/
├─ validate-plugin.mjs
├─ package-plugin.mjs
├─ release-context.mjs
└─ generate-catalog.mjs
```

每个插件都有独立的 `plugin.json`。插件版本以清单文件为准，发布标签必须包含插件 ID 和版本。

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

首批插件源码复制自 Monkey Thief 工具模块。主程序接入插件安装器和插件宿主后，用户才能在应用内安装和使用这些发布包。图片链接提取的 PDF 和 ZIP 导出依赖宿主提供的接口。
