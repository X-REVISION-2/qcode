import { describe, expect, it } from "bun:test"
import { repairToolName, unavailableToolMessage } from "./tool-name.js"

const tools = ["read", "write", "shell", "browser.tabs.open"]

describe("repairToolName", () => {
  it("repairs case, separators and a dropped namespace", () => {
    expect(repairToolName("Read", tools)).toBe("read")
    expect(repairToolName("Browser_Tabs_Open", tools)).toBe("browser.tabs.open")
    expect(repairToolName("tabs.open", tools)).toBe("browser.tabs.open")
  })

  it("repairs one typo only when no other name is as close", () => {
    expect(repairToolName("reed", tools)).toBe("read")
    expect(repairToolName("rad", ["read", "raid"])).toBe(undefined)
  })

  it("leaves an unrelated or already valid name alone", () => {
    expect(repairToolName("skip", tools)).toBe(undefined)
    expect(repairToolName("skill", ["skip"])).toBe(undefined)
    expect(repairToolName("read", tools)).toBe(undefined)
    // A dropped namespace is only assumed when the call still looks like one.
    expect(repairToolName("open", tools)).toBe(undefined)
    expect(repairToolName("read", ["thread"])).toBe(undefined)
  })
})

describe("unavailableToolMessage", () => {
  it("lists the names the model can call and asks it to continue", () => {
    expect(unavailableToolMessage("skip", tools)).toBe(
      'No tool named "skip" is currently available. Available tools: browser.tabs.open, read, shell, write. Use one of these tools to continue the task; do not stop or ask the user what to do next.',
    )
  })

  it("suggests a close name", () => {
    expect(unavailableToolMessage("reed", tools)).toStartWith(
      'No tool named "reed" is currently available. Did you mean "read"? Available tools: ',
    )
  })

  it("answers a request with no tools", () => {
    expect(unavailableToolMessage("skip", [])).toBe(
      'No tool named "skip" is currently available, and this request offers no tools. Answer with text only.',
    )
  })

  it("caps a long list", () => {
    const many = Array.from({ length: 52 }, (_, index) => `tool${String(index).padStart(2, "0")}`)
    expect(unavailableToolMessage("skip", many)).toContain("tool49, and 2 more.")
  })
})
