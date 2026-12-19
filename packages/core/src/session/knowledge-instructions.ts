export * as KnowledgeInstructions from "./knowledge-instructions.js"

import { Effect, Schema } from "effect"
import { Instructions } from "../instructions/index.js"

/** The notice text. Exported so tests can compare the rendered system prompt without repeating it. */
// prettier-ignore
export const notice = `<memory>
A memory system is available for this project: qcode's knowledge vault keeps memories the person saved and notes from earlier sessions. None of its content is in this conversation unless the person attaches it to a message.

When a task depends on earlier decisions, conventions, or project history, say which memory would help and ask the person to attach it. Never claim to remember something that is not in this conversation or an attachment.
</memory>`

/**
 * The notice that the vault exists, without any memories in it. Memories cost context only when the person
 * attaches one, so the notice stays a fixed few lines however much the vault holds.
 */
export const make = (): Instructions.List =>
  Instructions.make({
    key: Instructions.Key.make("qcode/knowledge"),
    codec: Schema.toCodecJson(Schema.String),
    read: Effect.succeed(notice),
    // A later build may reword the notice; a session that already stored the old text is told the new one.
    render: { initial: (value) => value, changed: (_previous, current) => current },
  })
