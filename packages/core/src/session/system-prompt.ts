export * as SessionSystemPrompt from "./system-prompt.js"

import type { AgentBehavior } from "@opencode/schema/config"
import PROMPT from "./runner/prompt/system.txt"

export const PARALLEL_TOOLS_LINE =
  "- Run independent tool calls in parallel. They run at the same time, so they can't depend on each other."

export const CODEMODE_PARALLEL_LINE = [
  "- In Code Mode, every call is a full model turn, so don't spend one on a single read, search, or shell command. Batch everything a decision needs into one script: run independent calls concurrently with `Promise.allSettled` (one failure won't cancel the rest), and run dependent steps sequentially in the same script. Start a new call only when the next step depends on inspecting the result first:",
  "  ```js",
  "  const [first, second] = await Promise.allSettled([readOneThing(), searchAnother()])",
  "  ```",
].join("\n")

export function make(tools: string[]) {
  return render(PROMPT, tools)
}

export function render(prompt: string, tools: string[]) {
  const instructions: string[] = []
  if (tools.includes("shell")) {
    instructions.push(
      "- Prefer dedicated tools over shell commands; fall back to the shell when a tool cannot do what you need.",
      "- Do not chain shell commands with separators like `echo \"====\";` or `printf '---'`; the output becomes noisy in a way that makes the user's side of the conversation worse.",
    )
  }
  if (tools.includes("write")) {
    instructions.push(
      "- Use the write tool to create files or completely replace their content. Prefer using the edit tool for targeted changes.",
    )
  }
  if (tools.includes("edit")) {
    instructions.push(
      "- Use the edit tool for targeted changes to existing text files. It replaces the exact text in `oldString` with `newString`, and the values must differ. By default, `oldString` must occur exactly once. If it occurs multiple times, include more surrounding context to make it unique or set `replaceAll` to true to replace every occurrence.",
    )
  }
  return prompt.replace("${OPENCODE_TOOL_GUIDANCE}", instructions.join("\n"))
}

export const behavior = {
  qcode: undefined,
  claude:
    "Read the relevant code before editing. For a complex task, briefly outline the approach and explain consequential tradeoffs. Make focused changes, verify them, and summarize why they work in plain language.",
  codex:
    "For implementation requests, take the task through editing, testing, and fixing failures in one pass when possible. Resolve routine details from the repository. Keep progress updates short and finish with the outcome, checks run, and any blockers.",
  gemini:
    "Trace how the affected components fit together before making changes. For a multi-part task, map dependencies and work in stages. Check integration points and summarize the result with relevant file references.",
} satisfies Record<AgentBehavior, string | undefined>
