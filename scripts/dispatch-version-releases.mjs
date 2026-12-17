import { execFileSync } from "node:child_process"
const git = (...args) => execFileSync("git", args, { encoding: "utf8" })
const before = process.env.BEFORE
const after = process.env.AFTER
if (!before || !after) throw new Error("缺少推送版本")
const files = /^0+$/.test(before)
  ? git("ls-tree", "-r", "--name-only", after).split("\n")
  : git("diff", "--name-only", before, after).split("\n")
for (const path of files.filter(path => /^plugins\/[a-z0-9-]+\/plugin\.json$/.test(path))) {
  let current
  try { current = JSON.parse(git("show", after + ":" + path)) } catch { continue }
  let previous
  if (!/^0+$/.test(before)) {
    try { previous = JSON.parse(git("show", before + ":" + path)) } catch {}
  }
  if (previous?.version === current.version) continue
  const tag = "plugins/" + current.id + "/v" + current.version
  execFileSync("gh", ["workflow", "run", "plugin-release.yml", "--ref", "main", "-f", "tag=" + tag], { stdio: "inherit" })
}
