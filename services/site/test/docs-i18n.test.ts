import { expect, test } from "bun:test"
import { readdirSync } from "node:fs"
import path from "node:path"
import { LOCALES } from "~/lib/language"

test("the site and both docs sets contain English content only", () => {
  expect(LOCALES).toEqual(["en"])
  for (const folder of ["content", "v1/content"]) {
    const names = readdirSync(path.resolve(import.meta.dir, "../src/docs", folder))
    expect(names).toContain("index.mdx")
    for (const locale of ["ja", "de", "fr", "zh", "zh-cn"]) expect(names).not.toContain(locale)
  }
})
