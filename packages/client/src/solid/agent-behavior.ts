import { createResource, onCleanup } from "solid-js"
import type { ExperimentalConfigUpdateInput, OpenCodeClient } from "../promise"

export type AgentBehavior = NonNullable<ExperimentalConfigUpdateInput["agent_behavior"]>
export const agentBehaviors = ["qcode", "claude", "codex", "gemini"] as const satisfies readonly AgentBehavior[]

export function createAgentBehavior(api: () => OpenCodeClient) {
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())

  async function read(client: OpenCodeClient, signal: AbortSignal) {
    const entries = await client.config.get(undefined, { signal })
    const entry = entries.findLast((item) => item.type === "document" && item.info.agent_behavior !== undefined)
    return entry?.type === "document" ? (entry.info.agent_behavior ?? "qcode") : "qcode"
  }

  const [saved, { mutate, refetch }] = createResource(() =>
    read(api(), AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)])),
  )
  return {
    current: () => (saved.error || saved.state === "pending" ? undefined : saved.latest),
    error: () => saved.error,
    refresh: () => void refetch(),
    async save(value: AgentBehavior) {
      // Closing Settings immediately after a selection must not cancel the write.
      const client = api()
      const signal = AbortSignal.timeout(15_000)
      await client.experimental.config.update({ agent_behavior: value }, { signal })
      // Some older servers accept unknown keys but discard them.
      const actual = await read(client, signal)
      if (!lifetime.signal.aborted) mutate(actual)
      return actual === value
    },
  }
}
