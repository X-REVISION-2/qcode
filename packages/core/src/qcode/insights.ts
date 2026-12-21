import { lstat, readFile, realpath } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { secretKinds } from "@opencode/schema/qcode-secrets"
import { QcodeWorkspace } from "./workspace.js"

const maxText = 2_000_000

export async function inspectDraft(directory: string, text: string, files: readonly string[]) {
  const items: { id: string; title: string; description: string }[] = []
  const findings: string[] = []
  const notices: string[] = []
  let chars = text.length
  const inspect = (content: string, name: string) => {
    for (const kind of secretKinds(content)) findings.push(`${name}: ${kind} (value hidden)`)
  }
  inspect(text, "Draft")
  const root = await realpath(directory).catch(() => directory)
  for (const [index, ref] of files.slice(0, 100).entries()) {
    const id = String(index)
    if (ref.startsWith("data:")) {
      const comma = ref.indexOf(",")
      const header = ref.slice(0, comma)
      const name = `Inline attachment ${index + 1}`
      if (
        !/^data:(?:text\/|application\/(?:json|xml)|image\/svg\+xml)/i.test(header) ||
        comma < 0 ||
        ref.length > maxText * 2
      ) {
        notices.push(`${name}: binary, unsupported or too large to inspect`)
        items.push({ id, title: name, description: "Not scanned" })
        continue
      }
      const body = header.endsWith(";base64")
        ? Buffer.from(ref.slice(comma + 1), "base64").toString("utf8")
        : ref.slice(comma + 1)
      chars += body.length
      inspect(body, name)
      items.push({ id, title: name, description: `${body.length} characters` })
      continue
    }
    const name = ref.startsWith("file:") ? ref.split(/[?#]/)[0]! : ref
    try {
      const requested = name.startsWith("file:") ? fileURLToPath(name) : path.resolve(root, name)
      const resolved = await realpath(requested)
      const relative = path.relative(root, resolved)
      if (relative.startsWith(".." + path.sep) || relative === ".." || path.isAbsolute(relative))
        throw new Error("outside project")
      const stat = await lstat(resolved)
      if (!stat.isFile() || stat.size > maxText) throw new Error("not a regular text file under 2 MB")
      const data = await readFile(resolved)
      if (data.includes(0)) throw new Error("binary file")
      const body = data.toString("utf8")
      chars += body.length
      inspect(body, `Attachment ${index + 1}`)
      items.push({
        id,
        title: relative,
        description: `${stat.size} bytes · ${Math.ceil(body.length / 4)} estimated tokens`,
      })
    } catch {
      notices.push(`Attachment ${index + 1}: unavailable, outside project, binary or too large to inspect`)
      items.push({ id, title: `Attachment ${index + 1}`, description: "Missing or not scanned" })
    }
  }
  if (files.length > 100) notices.push("Only the first 100 attachments were inspected.")
  return { items, findings, notices, chars }
}

export async function worktreeOverview(directory: string) {
  const result = await QcodeWorkspace.execute(directory, "git", ["worktree", "list", "--porcelain", "-z"])
  if (result.code !== 0) throw new Error("Open a Git repository to inspect worktrees.")
  const records = result.output.split("\0\0").filter(Boolean)
  return Promise.all(
    records.slice(0, 100).map(async (record, index) => {
      const parts = record.split("\0")
      const cwd = parts.find((part) => part.startsWith("worktree "))?.slice(9) ?? ""
      const branch =
        parts
          .find((part) => part.startsWith("branch "))
          ?.slice(7)
          .replace(/^refs\/heads\//, "") ?? "Detached HEAD"
      const [status, divergence] = await Promise.all([
        QcodeWorkspace.execute(cwd, "git", ["status", "--porcelain", "-z", "--no-renames"]),
        QcodeWorkspace.execute(cwd, "git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]),
      ])
      const counts = divergence.output.trim().split(/\s+/)
      const dirty =
        status.code !== 0 || status.output.startsWith("[Earlier output truncated]")
          ? "Dirty count unavailable"
          : `${status.output.split("\0").filter(Boolean).length} dirty paths`
      return {
        id: String(index),
        title: branch,
        directory: cwd,
        description: `${cwd}\n${dirty} · ${divergence.code === 0 ? `${counts[0]} ahead / ${counts[1]} behind` : "No tracked upstream"}`,
      }
    }),
  )
}
