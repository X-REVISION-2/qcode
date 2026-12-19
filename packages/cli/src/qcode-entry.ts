// Keep the npm entry point light enough to paint before loading the CLI graph.
declare const OPENCODE_VERSION: string | undefined

if (
  typeof OPENCODE_VERSION === "string" &&
  process.argv.length === 3 &&
  (process.argv[2] === "--version" || process.argv[2] === "-v")
) {
  console.log(`qcode v${OPENCODE_VERSION}`)
  process.exit(0)
}

if (
  process.argv.length === 2 &&
  process.stdin.isTTY &&
  process.stdout.isTTY &&
  !process.env.OPENCODE_SSH_ASKPASS_PORT &&
  !process.env.OPENCODE_DRIVE &&
  !process.env.OPENCODE_ROUTE &&
  !process.env.OPENCODE_STORY
) {
  const { StartupPrompt } = await import("./startup-prompt")
  await StartupPrompt.open()
}

await import("./index")
