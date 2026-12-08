import { once } from "node:events"
import type { CliRenderer } from "@opentui/core"

export function canShowItermImage() {
  return (
    process.env.TERM_PROGRAM === "iTerm.app" &&
    !process.env.TMUX &&
    !process.env.STY &&
    process.stdin.isTTY &&
    process.stdout.isTTY
  )
}

export async function showItermImage(renderer: CliRenderer, source: string | Uint8Array) {
  const data = typeof source === "string" ? /^data:[^,]*;base64,([a-z0-9+/=]+)$/i.exec(source)?.[1] : undefined
  const bytes = typeof source === "string" ? data && Buffer.from(data, "base64") : Buffer.from(source)
  if (
    !bytes ||
    !(
      bytes.subarray(0, 8).equals(Buffer.from("\x89PNG\r\n\x1a\n", "latin1")) ||
      bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
      ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)) ||
      (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")
    )
  ) {
    throw new Error("iTerm2 previews support PNG, JPEG, GIF, and WebP images.")
  }

  const encoded = data ?? bytes.toString("base64")
  const version = /^(\d+)\.(\d+)/.exec(process.env.TERM_PROGRAM_VERSION ?? "")
  const multipart = encoded.length > 1_000_000
  if (multipart && (!version || !(Number(version[1]) > 3 || (version[1] === "3" && Number(version[2]) >= 5)))) {
    throw new Error("This image requires iTerm2 3.5 or later for native preview.")
  }

  const options = `inline=1;preserveAspectRatio=1;width=100%;height=85%;size=${bytes.length}`
  const write = (value: string) =>
    new Promise<void>((resolve, reject) => process.stdout.write(value, (error) => (error ? reject(error) : resolve())))

  await renderer.suspend()
  try {
    process.stdin.setRawMode(true)
    await write("\x1b[?1049h\x1b[2J\x1b[HPress any key to return\r\n\r\n")
    if (multipart) {
      await write(`\x1b]1337;MultipartFile=${options}\x07`)
      for (let offset = 0; offset < encoded.length; offset += 65536) {
        await write(`\x1b]1337;FilePart=${encoded.slice(offset, offset + 65536)}\x07`)
      }
      await write("\x1b]1337;FileEnd\x07")
    } else {
      await write(`\x1b]1337;File=${options}:${encoded}\x07`)
    }
    const dismiss = once(process.stdin, "data")
    process.stdin.resume()
    await dismiss
  } finally {
    process.stdin.pause()
    try {
      process.stdin.setRawMode(false)
      await write("\x1b[?1049l")
    } finally {
      if (!renderer.isDestroyed) await renderer.resume()
    }
  }
}
