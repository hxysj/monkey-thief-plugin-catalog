import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const root = resolve(import.meta.dirname, "..")

const VERSION_HEADING =
  /^##\s*\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?(?:\s+-\s*\d{4}-\d{2}-\d{2})?\s*$/

export function readChangelogNotes(pluginId, version) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(pluginId || "")) return ""
  const path = resolve(root, "plugins", pluginId, "CHANGELOG.md")
  if (!existsSync(path)) return ""

  const lines = readFileSync(path, "utf8").split(/\r?\n/)
  const sections = []
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(VERSION_HEADING)
    if (match) sections.push({ version: match[1], start: index + 1 })
  }
  for (let index = 0; index < sections.length; index += 1) {
    sections[index].end =
      index + 1 < sections.length ? sections[index + 1].start - 1 : lines.length
  }

  const section = sections.find((item) => item.version === version)
  if (!section) return ""

  return lines
    .slice(section.start, section.end)
    .join("\n")
    .trim()
}

function option(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pluginId = option("--plugin")
  const version = option("--version")
  if (!pluginId || !version) {
    throw new Error("需要 --plugin 和 --version")
  }
  const notes = readChangelogNotes(pluginId, version)
  const out = option("--out")
  if (out) writeFileSync(resolve(process.cwd(), out), notes)
  else process.stdout.write(notes)
}
