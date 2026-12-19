import { expect, test } from "bun:test"
import { Schema } from "effect"
import { SessionMigration } from "../src/session-migration.js"
import { SessionTransfer } from "../src/session-transfer.js"

const decode = (text: string, name: string) =>
  Schema.decodeUnknownSync(SessionTransfer.Data)(SessionMigration.parse(text, name, "/project"))

test("imports Claude and Codex JSONL messages as settled conversation history", () => {
  const data = decode(
    [
      JSON.stringify({ type: "user", message: { role: "user", content: "Hello" } }),
      JSON.stringify({
        type: "assistant",
        message: {
          role: "assistant",
          content: [
            { type: "text", text: "Hi" },
            { type: "tool_use", name: "bash" },
          ],
        },
      }),
      JSON.stringify({
        type: "response_item",
        payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Next" }] },
      }),
    ].join("\n"),
    "session.jsonl",
  )
  expect(data.messages.map((item) => item.type)).toEqual(["user", "assistant", "user"])
  expect(data.messages[1]).toMatchObject({ content: [{ type: "text", text: "Hi" }] })
})

test("imports markdown headings without splitting fenced code and preserves plain documents", () => {
  const data = decode("## User\nQuestion\n```md\n## Assistant\n```\n## Assistant\nAnswer", "chat.md")
  expect(data.messages).toHaveLength(2)
  expect(data.messages[0]).toMatchObject({ text: "Question\n```md\n## Assistant\n```" })
  expect(decode("# Notes\nUseful context", "notes.markdown").messages[0]).toMatchObject({
    text: "# Notes\nUseful context",
  })
})

test("rejects unrecognized JSON and preserves native exports", () => {
  expect(() => SessionMigration.parse('{"other":true}', "bad.json", "/project")).toThrow("No conversation messages")
  const native = { info: { id: "ses_example" }, messages: [] }
  expect(SessionMigration.parse(JSON.stringify(native), "export.json", "/project")).toEqual(native)
})
