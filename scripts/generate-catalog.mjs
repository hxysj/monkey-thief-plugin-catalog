import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, extname, resolve } from "node:path"
import { readChangelogNotes } from "./read-changelog.mjs"

function readIconDataUrl(pluginDir, iconRelPath) {
  if (!iconRelPath) return ""
  const iconPath = resolve(pluginDir, iconRelPath)
  if (!existsSync(iconPath)) return ""
  const ext = extname(iconPath).toLowerCase()
  const mimeMap = {
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg"
  }
  const mime = mimeMap[ext]
  if (!mime) return ""
  const bytes = readFileSync(iconPath)
  if (bytes.length > 64 * 1024) return ""
  return `data:${mime};base64,${bytes.toString("base64")}`
}

const root = resolve(import.meta.dirname, "..")
const outIndex = process.argv.indexOf("--out")
const outPath = outIndex >= 0
  ? resolve(process.cwd(), process.argv[outIndex + 1])
  : resolve(root, "dist/catalog.json")
const pluginIndex = process.argv.indexOf("--plugin")
const releasePlugin = pluginIndex >= 0 ? process.argv[pluginIndex + 1] : null
if (pluginIndex >= 0 && !/^[a-z0-9][a-z0-9-]*$/.test(releasePlugin ?? "")) {
  throw new Error("--plugin 必须是有效的插件 ID")
}
const repository = process.env.GITHUB_REPOSITORY || "hxysj/monkey-thief-plugin-catalog"
const pluginsRoot = resolve(root, "plugins")

const plugins = readdirSync(pluginsRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && (!releasePlugin || entry.name === releasePlugin))
  .map((entry) => {
    const id = entry.name
    const manifestPath = resolve(pluginsRoot, id, "plugin.json")
    if (!existsSync(manifestPath)) return null
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
    const tag = `plugins/${id}/v${manifest.version}`
    const iconDataUrl = readIconDataUrl(resolve(pluginsRoot, id), manifest.icon)
    const item = {
      id,
      name: manifest.name,
      description: manifest.description,
      version: manifest.version,
      icon: manifest.icon || "",
      iconDataUrl,
      theme: manifest.theme || "",
      tags: Array.isArray(manifest.tags) ? manifest.tags : [],
      apiVersion: manifest.apiVersion,
      minAppVersion: manifest.minAppVersion,
      permissions: manifest.permissions || [],
      releaseTag: tag
    }
    const changelog = readChangelogNotes(id, manifest.version)
    if (changelog) item.changelog = changelog
    if (!releasePlugin) return item

    const archive = `monkey-thief-plugin-${id}-${manifest.version}.zip`
    const archivePath = resolve(dirname(outPath), archive)
    const checksumPath = `${archivePath}.sha256`
    if (!existsSync(archivePath) || !existsSync(checksumPath)) {
      throw new Error(`找不到有效的插件包和校验文件：${archive}`)
    }
    const [sha256, filename] = readFileSync(checksumPath, "utf8").trim().split(/\s+/)
    if (!/^[a-f0-9]{64}$/.test(sha256) || filename !== archive) {
      throw new Error(`插件校验文件格式错误：${checksumPath}`)
    }
    return {
      ...item,
      download: `https://github.com/${repository}/releases/download/${tag}/${archive}`,
      sha256
    }
  })
  .filter(Boolean)
  .sort((left, right) => left.id.localeCompare(right.id))

if (releasePlugin && plugins.length !== 1) {
  throw new Error(`找不到插件：${releasePlugin}`)
}

const catalog = {
  schemaVersion: 1,
  repository: "monkey-thief-plugin-catalog",
  plugins
}

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8")
console.log(`已生成插件目录：${outPath}`)
