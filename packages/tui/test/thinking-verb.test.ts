import { expect, test } from "bun:test"
import { thinkingVerb } from "../src/routes/session/thinking-verb"

test("demo reasoning messages reach every Claudionary and qcode verb", () => {
  const seen = new Set<string>()
  for (let index = 0; index < 10_000; index++) {
    const id = `msg_demo_${index}`
    const verb = thinkingVerb(id)
    expect(thinkingVerb(id)).toBe(verb)
    seen.add(verb)
  }
  expect(seen.size).toBe(190)
  expect(seen).toContain("Bunning")
  expect(seen).toContain("Gesticulating")
  expect(seen).toContain("Beboppin'")
  expect(seen).toContain("Channelling")
  expect(thinkingVerb("msg_demo_1", false)).toBe("Thinking")
  expect(thinkingVerb(undefined)).toBe("Thinking")
})
