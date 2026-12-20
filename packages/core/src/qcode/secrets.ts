import { lstat, readFile } from "node:fs/promises"
import path from "node:path"
import { QcodeWorkspace } from "./workspace.js"

const patterns: [string, RegExp][] = [
  ["Private key", /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ["AWS access key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["API token", /\b(?:sk-(?:proj-|live-)?[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{15,})\b/],
  [
    "Potential credential assignment",
    /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*["']?[A-Za-z0-9_./+~!@$%^-]{12,}["']?/i,
  ],
]

export async function scanSecrets(directory: string) {
  const items: { id: string; title: string; description: string }[] = []
  const seen = new Set<string>()
  const notices: string[] = []
  const addLine = (file: string, line: number, text: string, source: string) => {
    for (const [kind, pattern] of patterns) {
      if (!pattern.test(text)) continue
      const key = `${file}:${line}:${kind}`
      if (seen.has(key)) continue
      seen.add(key)
      items.push({ id: key, title: `${file}:${line}`, description: `${kind} · ${source} · value hidden` })
    }
  }
  const root = await QcodeWorkspace.execute(directory, "git", ["rev-parse", "--show-toplevel"])
  if (root.code !== 0) throw new Error("Open a Git repository to scan pending changes.")
  const repository = root.output.trim()
  for (const [source, args] of [
    ["Staged", ["--cached"]],
    ["Unstaged", []],
  ] as const) {
    const diff = await QcodeWorkspace.execute(repository, "git", [
      "-c",
      "core.quotePath=false",
      "diff",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      "--unified=0",
      ...args,
      "--",
    ])
    if (diff.code !== 0) {
      notices.push(`${source} changes could not be scanned.`)
      continue
    }
    if (diff.output.startsWith("[Earlier output truncated]")) notices.push(`${source} diff exceeded the output limit.`)
    let file = ""
    let line = 0
    for (const row of diff.output.split("\n")) {
      if (row.startsWith("diff --git ")) {
        file = ""
        line = 0
        continue
      }
      if (row.startsWith("+++ ") && !line) {
        file = row.slice(4).replace(/^b\//, "")
        continue
      }
      const hunk = /^@@ .* \+(\d+)(?:,\d+)? @@/.exec(row)
      if (hunk) {
        line = Number(hunk[1])
        continue
      }
      if (!file || !line) continue
      if (row.startsWith("+")) addLine(file, line++, row.slice(1), source)
      if (row.startsWith(" ")) line++
    }
  }
  const untracked = await QcodeWorkspace.execute(repository, "git", [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ])
  if (untracked.code !== 0 || untracked.output.startsWith("[Earlier output truncated]")) {
    notices.push("Untracked file list could not be scanned completely.")
  } else {
    const files = untracked.output.split("\0").filter(Boolean)
    if (files.length > 500) notices.push("Only the first 500 untracked paths were scanned.")
    for (const file of files.slice(0, 500)) {
      try {
        const absolute = path.join(repository, file)
        const stat = await lstat(absolute)
        if (!stat.isFile() || stat.size > 2_000_000) {
          notices.push(`Skipped ${file} (non-regular or over 2 MB).`)
          continue
        }
        const buffer = await readFile(absolute)
        if (buffer.includes(0)) continue
        buffer
          .toString("utf8")
          .split("\n")
          .forEach((line, index) => addLine(file, index + 1, line, "Untracked"))
      } catch {
        notices.push(`Could not read ${file}.`)
      }
    }
  }
  return {
    items: items.slice(0, 500),
    text: [
      `${items.length} potential credential match${items.length === 1 ? "" : "es"}. Values are hidden.`,
      "Pattern-based scan of staged, unstaged and untracked text; review findings and any skipped paths.",
      ...notices.slice(0, 20),
      ...(items.length > 500 ? ["Only the first 500 findings are displayed."] : []),
      ...(notices.length > 20 ? [`${notices.length - 20} more skipped paths or scan notices.`] : []),
    ].join("\n"),
  }
}
