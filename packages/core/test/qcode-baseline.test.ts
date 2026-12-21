import { expect, test } from "bun:test"
import path from "node:path"
import { QcodeWorkspace } from "@opencode/core/qcode/workspace"
import { git, initGit } from "./fixture/git"
import { tmpdir } from "./fixture/tmpdir"

test("a baseline taken before the first commit reports committed files and remaining local changes", async () => {
  await using repo = await tmpdir()
  await initGit(repo.path)
  await Bun.write(path.join(repo.path, "draft.md"), "before")
  await git(repo.path, "add", "draft.md")
  const initial = await QcodeWorkspace.snapshot(repo.path)

  await git(repo.path, "commit", "-m", "first")
  const first = await QcodeWorkspace.snapshot(repo.path)
  await Bun.write(path.join(repo.path, "release notes.md"), "second")
  await git(repo.path, "add", "release notes.md")
  await git(repo.path, "commit", "-m", "second")
  await Bun.write(path.join(repo.path, "local.md"), "not committed")
  const current = await QcodeWorkspace.snapshot(repo.path)

  expect(await QcodeWorkspace.compare(initial, current)).toEqual([
    { id: "draft.md", title: "draft.md", description: "Committed since capture" },
    { id: "local.md", title: "local.md", description: "New change" },
    { id: "release notes.md", title: "release notes.md", description: "Committed since capture" },
  ])
  expect((await QcodeWorkspace.compare(first, current)).map((item) => item.id)).toEqual([
    "local.md",
    "release notes.md",
  ])
  // A commit pruned since capture must not be reported as an empty diff.
  const unavailable = { ...first, head: "0".repeat(first.head.length) }
  await expect(QcodeWorkspace.compare(unavailable, current)).rejects.toThrow("Git could not compare")
})
