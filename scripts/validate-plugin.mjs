import { existsSync, readFileSync } from "node:fs"
import { isAbsolute, relative, resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")

function option(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function fail(message) {
  console.error(`插件校验失败：${message}`)
  process.exitCode = 1
}

const pluginId = option("--plugin")
const expectedVersion = option("--version")
if (!/^[a-z0-9][a-z0-9-]*$/.test(pluginId ?? "")) {
  fail("缺少 --plugin")
  process.exit()
}

const pluginRoot = resolve(root, "plugins", pluginId)
const manifestPath = resolve(pluginRoot, "plugin.json")
if (!existsSync(manifestPath)) {
  fail(`找不到 ${manifestPath}`)
  process.exit()
}

let manifest
try {
  manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
} catch (error) {
  fail(`plugin.json 不是有效 JSON：${error.message}`)
  process.exit()
}

const requiredFields = [
  "schemaVersion",
  "id",
  "name",
  "description",
  "version",
  "apiVersion",
  "entry"
]
for (const field of requiredFields) {
  if (
    manifest[field] === undefined ||
    manifest[field] === null ||
    manifest[field] === ""
  ) {
    fail(`缺少字段 ${field}`)
  }
}

if (manifest.id !== pluginId) {
  fail(`清单 ID ${manifest.id} 与目录名 ${pluginId} 不一致`)
}

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version)) {
  fail(`版本号 ${manifest.version} 不是支持的 SemVer 形式`)
}

if (expectedVersion && manifest.version !== expectedVersion) {
  fail(`清单版本 ${manifest.version} 与标签版本 ${expectedVersion} 不一致`)
}

const componentEntry = manifest.entry.component
if (componentEntry) {
  const entryPath = resolve(pluginRoot, componentEntry)
  const relativeEntry = relative(pluginRoot, entryPath)
  if (
    relativeEntry.startsWith("..") ||
    isAbsolute(relativeEntry) ||
    !existsSync(entryPath)
  ) {
    fail(`找不到入口文件 ${componentEntry}`)
  }
}

if (manifest.icon) {
  const iconPath = resolve(pluginRoot, manifest.icon)
  const relativeIcon = relative(pluginRoot, iconPath)
  if (
    relativeIcon.startsWith("..") ||
    isAbsolute(relativeIcon) ||
    !existsSync(iconPath)
  ) {
    fail(`找不到图标文件 ${manifest.icon}`)
  }
}

if (!Array.isArray(manifest.permissions)) {
  fail("permissions 必须是数组")
}

for (const file of ["package.json", "package-lock.json", "vite.config.js", "src/main.js", ".gitignore"]) {
  if (!existsSync(resolve(pluginRoot, file))) fail(`缺少独立项目文件 ${file}`)
}
const packageFile = resolve(pluginRoot, "package.json")
if (existsSync(packageFile)) {
  const pkg = JSON.parse(readFileSync(packageFile, "utf8"))
  if (pkg.version !== manifest.version) fail("package.json 版本必须与 plugin.json 一致")
}
if (manifest.backend !== undefined) {
  for (const file of ["backend/Cargo.toml", "backend/Cargo.lock", "backend/src/main.rs"]) {
    if (!existsSync(resolve(pluginRoot, file))) fail(`缺少插件后端文件 ${file}`)
  }
  if (!manifest.backend || typeof manifest.backend !== "object") {
    fail("backend 必须是对象")
  } else {
    const cmd = String(manifest.backend.command || "").trim()
    if (!cmd || !/^bin\/[a-z0-9][a-z0-9-]*(?:\.exe)?$/.test(cmd)) {
      fail("backend.command 必须指向 bin/ 目录内的相对路径")
    }
    if (
      !Array.isArray(manifest.permissions) ||
      !manifest.permissions.includes("backend.process")
    ) {
      fail("配置了 backend 的插件必须在 permissions 中声明 backend.process")
    }
  }
}

if (!process.exitCode) {
  console.log(`插件校验通过：${manifest.id} ${manifest.version}`)
}
