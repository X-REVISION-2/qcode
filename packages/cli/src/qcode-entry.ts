declare const OPENCODE_VERSION: string | undefined

if (typeof OPENCODE_VERSION === "string" && process.argv.length === 3 && ["--version", "-v"].includes(process.argv[2]!)) {
  console.log(`qcode v${OPENCODE_VERSION}`)
  process.exit(0)
}

await import("./index")
