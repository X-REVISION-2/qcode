export * as SessionMigration from "./session-migration.js"

import { Session } from "./session.js"
import { SessionMessage } from "./session-message.js"

type Turn = { role: "user" | "assistant"; text: string }

type RecordValue = Record<string, unknown>
function record(value: unknown): RecordValue {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : {}
}

function content(value: unknown): string {
  if (typeof value === "string") return value
  if (!Array.isArray(value)) return ""
  return value
    .map((part) => {
      const item = record(part)
      return (item.type === "text" || item.type === "input_text" || item.type === "output_text") &&
        typeof item.text === "string"
        ? item.text
        : ""
    })
    .filter(Boolean)
    .join("\n")
}

function turns(value: unknown): Turn[] {
  if (Array.isArray(value)) return value.flatMap(turns)
  const row = record(value)
  if (Array.isArray(row.chat_messages)) return turns(row.chat_messages)
  if (Array.isArray(row.messages)) return turns(row.messages)
  const payload = record(row.payload)
  const message = record(row.message)
  const entry = Object.keys(payload).length ? payload : Object.keys(message).length ? message : row
  const role = entry.role ?? entry.sender
  if (role !== "user" && role !== "assistant" && role !== "human") return []
  const text = content(entry.content) || content(entry.text)
  if (!text.trim()) return []
  return [{ role: role === "human" ? "user" : role, text }]
}

function markdown(text: string): Turn[] {
  const lines = text.split(/\r?\n/)
  const result: Turn[] = []
  let current: Turn | undefined
  let fence = ""
  for (const line of lines) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)
    if (marker) {
      if (!fence) fence = marker[1]![0]!
      else if (marker[1]![0] === fence) fence = ""
    }
    const heading =
      !fence && line.match(/^\s*(?:#{1,6}\s+|\*\*)(user|human|assistant|claude|codex)(?:\*\*)?\s*:?[ \t]*$/i)
    if (heading) {
      current = { role: /^(user|human)$/i.test(heading[1]!) ? "user" : "assistant", text: "" }
      result.push(current)
      continue
    }
    if (current) current.text += (current.text ? "\n" : "") + line
  }
  return result.map((item) => ({ ...item, text: item.text.trim() })).filter((item) => item.text)
}

/** Convert supported external transcripts into the existing encoded session import format. */
export function parse(text: string, name: string, directory: string): RecordValue {
  const trimmed = text.trim()
  if (!trimmed) throw new Error("The selected file is empty")
  let values: unknown
  try {
    values = JSON.parse(trimmed)
  } catch {
    if (/\.(?:md|markdown)$/i.test(name)) values = undefined
    else {
      try {
        values = trimmed
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      } catch {
        throw new Error("Invalid JSON or JSONL transcript")
      }
    }
  }
  const native = record(values)
  if (native.info && Array.isArray(native.messages)) return native
  const parsed = values === undefined ? markdown(text) : turns(values)
  const messages = values === undefined && !parsed.length ? [{ role: "user" as const, text: trimmed }] : parsed
  if (!messages.length) throw new Error("No conversation messages found in this file")
  const now = Date.now()
  const title = (typeof native.name === "string" && native.name) || name.replace(/\.[^.]+$/, "") || "Imported session"
  return {
    info: {
      id: Session.ID.create(),
      projectID: "global",
      title,
      location: { directory },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: now, updated: now },
    },
    messages: messages.map((item, index) => ({
      id: SessionMessage.ID.create(),
      type: item.role,
      ...(item.role === "user"
        ? { text: item.text }
        : {
            agent: "build",
            model: { providerID: "imported", id: "imported" },
            content: [{ type: "text", text: item.text }],
          }),
      time: item.role === "user" ? { created: now + index } : { created: now + index, completed: now + index },
    })),
  }
}
