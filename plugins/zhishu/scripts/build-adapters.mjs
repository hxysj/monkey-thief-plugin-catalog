import { build } from "esbuild"

await build({
  entryPoints: [
    "chatgpt",
    "claude",
    "gemini",
    "grok",
    "deepseek",
    "doubao",
    "kimi",
    "qianwen"
  ].map((name) => `adapter-source/src/content/${name}.ts`),
  outdir: "assets/zhishu-extension/zhishu-adapters",
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "chrome116",
  legalComments: "eof"
})
