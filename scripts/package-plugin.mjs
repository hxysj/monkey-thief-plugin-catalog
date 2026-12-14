import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { resolve } from "node:path"
import { spawnSync } from "node:child_process"

const root = resolve(import.meta.dirname, "..")

function option(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function fail(message) {
  throw new Error(`插件构建失败：${message}`)
}

const pluginId = option("--plugin")
const expectedVersion = option("--version")
if (!pluginId || !expectedVersion) {
  fail("需要 --plugin 和 --version")
}

const pluginRoot = resolve(root, "plugins", pluginId)
const manifestPath = resolve(pluginRoot, "plugin.json")
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
if (manifest.version !== expectedVersion) {
  fail(`清单版本 ${manifest.version} 与标签版本 ${expectedVersion} 不一致`)
}

const validate = spawnSync(
  process.execPath,
  [resolve(root, "scripts/validate-plugin.mjs"), "--plugin", pluginId, "--version", expectedVersion],
  { cwd: root, stdio: "inherit" }
)
if (validate.error) {
  fail(`运行插件校验失败：${validate.error.message}`)
}
if (validate.status !== 0) {
  process.exit(validate.status || 1)
}

const build = spawnSync(
  process.execPath,
  [resolve(root, "node_modules/vite/bin/vite.js"), "build", "--config", "scripts/vite.plugin.config.mjs"],
  {
    cwd: root,
    env: { ...process.env, MT_PLUGIN_ID: pluginId },
    stdio: "inherit"
  }
)
if (build.error) {
  fail(`运行 Vite 失败：${build.error.message}`)
}
if (build.status !== 0) {
  process.exit(build.status || 1)
}

const distRoot = resolve(pluginRoot, "dist")
if (!existsSync(distRoot)) {
  fail(`构建目录不存在：${distRoot}`)
}

const stagedRoot = resolve(root, ".tmp", `${pluginId}-${expectedVersion}`)
rmSync(stagedRoot, { recursive: true, force: true })
mkdirSync(resolve(stagedRoot, "ui"), { recursive: true })

const copyDirectory = spawnSync(
  process.platform === "win32" ? "robocopy" : "cp",
  process.platform === "win32"
    ? [distRoot, resolve(stagedRoot, "ui"), "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP"]
    : ["-R", `${distRoot}/.`, resolve(stagedRoot, "ui")],
  { stdio: "inherit" }
)
if (copyDirectory.error) {
  fail(`复制构建产物失败：${copyDirectory.error.message}`)
}
if (process.platform === "win32" && copyDirectory.status > 7) {
  fail("复制构建产物失败")
}
if (process.platform !== "win32" && copyDirectory.status !== 0) {
  fail("复制构建产物失败")
}

const distributionManifest = {
  ...manifest,
  runtime: "webview",
  entry: {
    ui: "ui/index.html"
  }
}
writeFileSync(
  resolve(stagedRoot, "plugin.json"),
  `${JSON.stringify(distributionManifest, null, 2)}\n`,
  "utf8"
)

const outDir = resolve(root, option("--out") || "dist")
mkdirSync(outDir, { recursive: true })
const archiveName = `monkey-thief-plugin-${pluginId}-${expectedVersion}.zip`
const archivePath = resolve(outDir, archiveName)
rmSync(archivePath, { force: true })

let archive
if (process.platform === "win32") {
  archive = spawnSync(
    "tar.exe",
    ["-a", "-c", "-f", archivePath, "-C", stagedRoot, "."],
    { stdio: "inherit" }
  )
} else {
  archive = spawnSync("zip", ["-q", "-r", archivePath, "."], {
    cwd: stagedRoot,
    stdio: "inherit"
  })
}
if (archive.error) {
  fail(`创建 ZIP 失败：${archive.error.message}`)
}
if (archive.status !== 0) {
  fail("创建 ZIP 失败")
}

const sha256 = createHash("sha256").update(readFileSync(archivePath)).digest("hex")
writeFileSync(`${archivePath}.sha256`, `${sha256}  ${archiveName}\n`, "utf8")
console.log(`已生成 ${archivePath}`)
console.log(`SHA-256 ${sha256}`)
