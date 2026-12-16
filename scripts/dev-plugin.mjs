import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '..')
const index = process.argv.indexOf('--plugin')
const pluginId = index >= 0 ? process.argv[index + 1] : process.argv[2]

if (!/^[a-z0-9][a-z0-9-]*$/.test(pluginId ?? '')) {
  console.error('用法：npm run dev -- --plugin <plugin-id>')
  process.exit(1)
}

const portIndex = process.argv.indexOf('--port')
const port = portIndex >= 0 ? process.argv[portIndex + 1] : '5178'

const result = spawnSync(
  process.execPath,
  [
    resolve(root, 'node_modules/vite/bin/vite.js'),
    '--config',
    'scripts/vite.plugin.config.mjs'
  ],
  {
    cwd: root,
    env: { ...process.env, MT_PLUGIN_ID: pluginId, MT_PLUGIN_PORT: port },
    stdio: 'inherit'
  }
)

process.exit(result.status ?? 1)
