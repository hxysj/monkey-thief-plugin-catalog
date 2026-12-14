import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const outIndex = process.argv.indexOf("--out")
const outPath = outIndex >= 0
  ? resolve(process.cwd(), process.argv[outIndex + 1])
  : resolve(root, "dist/catalog.json")
const repository = process.env.GITHUB_REPOSITORY || "hxysj/monkey-thief-plugin-catalog"
const pluginsRoot = resolve(root, "plugins")

const plugins = readdirSync(pluginsRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const id = entry.name
    const manifestPath = resolve(pluginsRoot, id, "plugin.json")
    if (!existsSync(manifestPath)) return null
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
    const tag = `plugins/${id}/v${manifest.version}`
    const archive = `monkey-thief-plugin-${id}-${manifest.version}.zip`
    return {
      id,
      name: manifest.name,
      description: manifest.description,
      version: manifest.version,
      apiVersion: manifest.apiVersion,
      minAppVersion: manifest.minAppVersion,
      permissions: manifest.permissions || [],
      releaseTag: tag,
      download: `https://github.com/${repository}/releases/download/${tag}/${archive}`
    }
  })
  .filter(Boolean)
  .sort((left, right) => left.id.localeCompare(right.id))

const catalog = {
  schemaVersion: 1,
  repository: "monkey-thief-plugin-catalog",
  generatedAt: new Date().toISOString(),
  plugins
}

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8")
console.log(`已生成插件目录：${outPath}`)
