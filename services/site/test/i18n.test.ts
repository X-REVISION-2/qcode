import { expect, test } from "bun:test"
import { dict } from "~/i18n/en"
import { LOCALES } from "~/lib/language"

test("the site uses English copy only", () => {
  expect(LOCALES).toEqual(["en"])
  expect(dict["home.faq.q1"]).toBeTruthy()
})
