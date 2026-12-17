import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { spawnSync } from "node:child_process"

const root = resolve(import.meta.dirname, "..")
const index = process.argv.indexOf("--plugin")
const pluginId = index >= 0 ? process.argv[index + 1] : process.argv[2]

if (!/^[a-z0-9][a-z0-9-]*$/.test(pluginId ?? "")) {
  console.error("用法：npm run dev -- --plugin <plugin-id>")
  process.exit(1)
}

const portIndex = process.argv.indexOf("--port")
const port = portIndex >= 0 ? process.argv[portIndex + 1] : "5178"

const localVite = resolve(
  root,
  "plugins",
  pluginId,
  "node_modules/vite/bin/vite.js"
)
const result = spawnSync(
  process.execPath,
  [
    existsSync(localVite)
      ? localVite
      : resolve(root, "node_modules/vite/bin/vite.js"),
    "--config",
    resolve(root, "plugins", pluginId, "vite.config.js")
  ],
  {
    cwd: resolve(root, "plugins", pluginId),
    env: { ...process.env, MT_PLUGIN_ID: pluginId, MT_PLUGIN_PORT: port },
    stdio: "inherit"
  }
)

process.exit(result.status ?? 1)
