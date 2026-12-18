import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { createHash } from "node:crypto"
import { basename, resolve } from "node:path"
import { spawnSync } from "node:child_process"

const root = realpathSync(resolve(import.meta.dirname, ".."))

function option(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function fail(message) {
  throw new Error(`插件构建失败：${message}`)
}

const pluginId = option("--plugin")
const expectedVersion = option("--version")
if (
  !/^[a-z0-9][a-z0-9-]*$/.test(pluginId ?? "") ||
  !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(expectedVersion ?? "")
) {
  fail("需要有效的 --plugin 和 --version")
}

const pluginRoot = resolve(root, "plugins", pluginId)
const manifestPath = resolve(pluginRoot, "plugin.json")
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
if (manifest.version !== expectedVersion) {
  fail(`清单版本 ${manifest.version} 与标签版本 ${expectedVersion} 不一致`)
}

const validate = spawnSync(
  process.execPath,
  [
    resolve(root, "scripts/validate-plugin.mjs"),
    "--plugin",
    pluginId,
    "--version",
    expectedVersion
  ],
  { cwd: root, stdio: "inherit" }
)
if (validate.error) {
  fail(`运行插件校验失败：${validate.error.message}`)
}
if (validate.status !== 0) {
  process.exit(validate.status || 1)
}

const localVite = resolve(pluginRoot, "node_modules/vite/bin/vite.js")
const build = spawnSync(
  process.execPath,
  [
    existsSync(localVite)
      ? localVite
      : resolve(root, "node_modules/vite/bin/vite.js"),
    "build",
    "--config",
    resolve(pluginRoot, "vite.config.js")
  ],
  {
    cwd: resolve(root, "plugins", pluginId),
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
if (!existsSync(resolve(distRoot, "index.html"))) {
  fail(`找不到构建入口：${resolve(distRoot, "index.html")}`)
}

let builtBinary = null
const backendCargoToml = resolve(pluginRoot, "backend", "Cargo.toml")
if (manifest.backend) {
  if (!existsSync(backendCargoToml)) fail("缺少插件独立后端 Cargo.toml")
  const cargoBuild = spawnSync("cargo", ["build", "--release", "--locked"], {
    cwd: resolve(pluginRoot, "backend"),
    stdio: "inherit"
  })
  if (cargoBuild.error) {
    fail(`编译插件后端失败：${cargoBuild.error.message}`)
  }
  if (cargoBuild.status !== 0) {
    process.exit(cargoBuild.status || 1)
  }
  const cmdName = String(manifest.backend.command || "").replace(/^bin\//, "")
  const exeName =
    process.platform === "win32" && !cmdName.endsWith(".exe")
      ? `${cmdName}.exe`
      : cmdName
  const compiledBin = resolve(
    process.env.CARGO_TARGET_DIR || resolve(pluginRoot, "backend", "target"),
    "release",
    exeName
  )
  if (!existsSync(compiledBin)) {
    fail(`找不到编译后的插件后端程序：${compiledBin}`)
  }
  const builtBinDir = resolve(pluginRoot, "bin")
  mkdirSync(builtBinDir, { recursive: true })
  builtBinary = resolve(builtBinDir, exeName)
  cpSync(compiledBin, builtBinary)
}

const stagingParent = resolve(root, ".tmp")
mkdirSync(stagingParent, { recursive: true })
if (realpathSync(stagingParent) !== stagingParent) {
  fail("临时目录必须位于仓库内")
}
const outDir = resolve(root, option("--out") || "dist")
mkdirSync(outDir, { recursive: true })
const archiveName = `monkey-thief-plugin-${pluginId}-${expectedVersion}.zip`
const archivePath = resolve(outDir, archiveName)

const stagedRoot = mkdtempSync(
  resolve(stagingParent, `${pluginId}-${expectedVersion}-`)
)
try {
  cpSync(distRoot, resolve(stagedRoot, "ui"), { recursive: true })
  const archiveEntries = ["plugin.json", "ui"]
  if (builtBinary) {
    mkdirSync(resolve(stagedRoot, "bin"))
    cpSync(builtBinary, resolve(stagedRoot, "bin", basename(builtBinary)))
    archiveEntries.push("bin")
  }
  const assetsSrc = resolve(pluginRoot, "assets")
  if (existsSync(assetsSrc)) {
    cpSync(assetsSrc, resolve(stagedRoot, "assets"), { recursive: true })
    archiveEntries.push("assets")
  }
  if (manifest.icon) {
    const iconSrc = resolve(pluginRoot, manifest.icon)
    if (existsSync(iconSrc)) {
      cpSync(iconSrc, resolve(stagedRoot, "ui", manifest.icon))
    }
  }
  const distributionManifest = {
    ...manifest,
    runtime: "webview",
    entry: { ui: "ui/index.html" }
  }
  writeFileSync(
    resolve(stagedRoot, "plugin.json"),
    `${JSON.stringify(distributionManifest, null, 2)}\n`,
    "utf8"
  )

  const changelogPath = resolve(pluginRoot, "CHANGELOG.md")
  if (existsSync(changelogPath)) {
    cpSync(changelogPath, resolve(stagedRoot, "CHANGELOG.md"))
    archiveEntries.push("CHANGELOG.md")
  }

  rmSync(archivePath, { force: true })
  rmSync(`${archivePath}.sha256`, { force: true })
  const archive =
    process.platform === "win32"
      ? spawnSync(
          resolve(
            process.env.SystemRoot || "C:\\Windows",
            "System32",
            "tar.exe"
          ),
          ["-a", "-c", "-f", archivePath, ...archiveEntries],
          {
            cwd: stagedRoot,
            stdio: "inherit"
          }
        )
      : spawnSync("zip", ["-q", "-r", archivePath, ...archiveEntries], {
          cwd: stagedRoot,
          stdio: "inherit"
        })
  if (archive.error) {
    fail(`创建 ZIP 失败：${archive.error.message}`)
  }
  if (archive.status !== 0) {
    fail("创建 ZIP 失败")
  }

  const sha256 = createHash("sha256")
    .update(readFileSync(archivePath))
    .digest("hex")
  writeFileSync(`${archivePath}.sha256`, `${sha256}  ${archiveName}\n`, "utf8")
  console.log(`已生成 ${archivePath}`)
  console.log(`SHA-256 ${sha256}`)
} finally {
  if (realpathSync(stagedRoot) === stagedRoot) {
    rmSync(stagedRoot, { recursive: true, force: true })
  }
}
