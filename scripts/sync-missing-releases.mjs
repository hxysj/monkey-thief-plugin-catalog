import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { readChangelogNotes } from "./read-changelog.mjs"

const root = resolve(import.meta.dirname, "..")
const pluginsRoot = resolve(root, "plugins")
const repo = process.env.GITHUB_REPOSITORY
if (!repo) {
  throw new Error("缺少 GITHUB_REPOSITORY")
}

function ghJson(args) {
  const raw = execFileSync("gh", args, { encoding: "utf8" })
  return JSON.parse(raw)
}

function hasAsset(release, assetName) {
  const assets = Array.isArray(release?.assets) ? release.assets : []
  return assets.some((asset) => asset?.name === assetName)
}

const releases = ghJson(["api", `repos/${repo}/releases?per_page=100`])
const releaseByTag = new Map(
  (Array.isArray(releases) ? releases : []).map((release) => [
    release.tag_name,
    release
  ])
)

const plugins = readdirSync(pluginsRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const manifestPath = resolve(pluginsRoot, entry.name, "plugin.json")
    if (!existsSync(manifestPath)) return null
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
    return {
      id: manifest.id || entry.name,
      version: manifest.version
    }
  })
  .filter(Boolean)
  .sort((a, b) => a.id.localeCompare(b.id))

const pending = []
for (const plugin of plugins) {
  const tag = `plugins/${plugin.id}/v${plugin.version}`
  const zipName = `monkey-thief-plugin-${plugin.id}-${plugin.version}.zip`
  const shaName = `${zipName}.sha256`
  const release = releaseByTag.get(tag)
  const ready =
    release &&
    hasAsset(release, zipName) &&
    hasAsset(release, shaName) &&
    hasAsset(release, "catalog.json")
  if (!ready) {
    pending.push({ ...plugin, tag, zipName, shaName })
  }
}

if (pending.length === 0) {
  console.log("所有插件当前版本均已存在完整 Release 产物，无需重新打包。")
  process.exit(0)
}

console.log(
  `待打包插件：${pending.map((item) => `${item.id}@${item.version}`).join(", ")}`
)

for (const item of pending) {
  console.log(`=== 打包并发布 ${item.id} v${item.version} ===`)

  const npmCi = spawnSync("npm", ["ci", "--prefix", `plugins/${item.id}`], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32"
  })
  if (npmCi.status !== 0) process.exit(npmCi.status || 1)

  const pkg = spawnSync(
    process.execPath,
    [
      resolve(root, "scripts/package-plugin.mjs"),
      "--plugin",
      item.id,
      "--version",
      item.version,
      "--out",
      "dist"
    ],
    { cwd: root, stdio: "inherit" }
  )
  if (pkg.status !== 0) process.exit(pkg.status || 1)

  const cat = spawnSync(
    process.execPath,
    [
      resolve(root, "scripts/generate-catalog.mjs"),
      "--plugin",
      item.id,
      "--out",
      "dist/catalog.json"
    ],
    { cwd: root, stdio: "inherit" }
  )
  if (cat.status !== 0) process.exit(cat.status || 1)

  const zipPath = `dist/${item.zipName}`
  const shaPath = `dist/${item.shaName}`
  const catalogPath = "dist/catalog.json"

  const changelog = readChangelogNotes(item.id, item.version)
  const existsRelease = releaseByTag.has(item.tag)
  if (existsRelease) {
    if (changelog) {
      const edit = spawnSync(
        "gh",
        [
          "release",
          "edit",
          item.tag,
          "--notes",
          changelog,
          "--title",
          `${item.id} v${item.version}`
        ],
        { cwd: root, stdio: "inherit" }
      )
      if (edit.status !== 0) process.exit(edit.status || 1)
    }
    const upload = spawnSync(
      "gh",
      [
        "release",
        "upload",
        item.tag,
        zipPath,
        shaPath,
        catalogPath,
        "--clobber"
      ],
      { cwd: root, stdio: "inherit" }
    )
    if (upload.status !== 0) process.exit(upload.status || 1)
  } else {
    const args = [
      "release",
      "create",
      item.tag,
      zipPath,
      shaPath,
      catalogPath,
      "--target",
      process.env.GITHUB_SHA || "main",
      "--title",
      `${item.id} v${item.version}`
    ]
    if (changelog) args.push("--notes", changelog)
    else args.push("--generate-notes")
    if (String(item.version).includes("-")) {
      args.push("--prerelease")
    }
    const create = spawnSync("gh", args, { cwd: root, stdio: "inherit" })
    if (create.status !== 0) {
      // 可能被插件发布工作流并发创建，确认后改为覆盖上传产物
      const existing = spawnSync("gh", ["release", "view", item.tag, "--json", "tagName"], {
        cwd: root,
        encoding: "utf8"
      })
      if (existing.status !== 0) process.exit(create.status || 1)

      console.log(`Release ${item.tag} 已存在，改为覆盖上传产物。`)
      if (changelog) {
        const edit = spawnSync(
          "gh",
          [
            "release",
            "edit",
            item.tag,
            "--notes",
            changelog,
            "--title",
            `${item.id} v${item.version}`
          ],
          { cwd: root, stdio: "inherit" }
        )
        if (edit.status !== 0) process.exit(edit.status || 1)
      }
      const upload = spawnSync(
        "gh",
        ["release", "upload", item.tag, zipPath, shaPath, catalogPath, "--clobber"],
        { cwd: root, stdio: "inherit" }
      )
      if (upload.status !== 0) process.exit(upload.status || 1)
    }
  }
}
