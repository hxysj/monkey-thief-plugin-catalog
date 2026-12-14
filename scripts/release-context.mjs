import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const tag = process.argv[2] || process.env.GITHUB_REF_NAME
if (!tag) {
  throw new Error("缺少 Git tag")
}

const match = /^plugins\/([a-z0-9][a-z0-9-]*)\/v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(tag)
if (!match) {
  throw new Error(`标签格式错误：${tag}，应为 plugins/<plugin-id>/v<semver>`)
}

const [, pluginId, version] = match
const manifest = JSON.parse(readFileSync(resolve(root, "plugins", pluginId, "plugin.json"), "utf8"))
if (manifest.version !== version) {
  throw new Error(`标签版本 ${version} 与 ${pluginId}/plugin.json 中的版本 ${manifest.version} 不一致`)
}

const output = process.env.GITHUB_OUTPUT
if (output) {
  const fs = await import("node:fs/promises")
  await fs.appendFile(output, `plugin_id=${pluginId}\nversion=${version}\nrelease_tag=${tag}\n`)
}

console.log(JSON.stringify({ pluginId, version, tag }))
