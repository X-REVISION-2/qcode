import { createEffect } from "solid-js"
import { createSimpleContext } from "@opencode/ui/context"
import {
  LOCALES,
  type Locale,
  clearCookie,
  dir as localeDir,
  label as localeLabel,
  consoleRoute as localeConsoleRoute,
  route as localeRoute,
  tag as localeTag,
} from "~/lib/language"

function initial(): Locale {
  return "en"
}

export const { use: useLanguage, provider: LanguageProvider } = createSimpleContext({
  name: "Language",
  init: () => {
    const current = initial

    createEffect(() => {
      if (typeof document !== "object") return
      document.documentElement.lang = localeTag(current())
      document.documentElement.dir = localeDir(current())
      document.documentElement.dataset.locale = current()
    })

    return {
      locale: current,
      locales: LOCALES,
      label: localeLabel,
      tag: localeTag,
      dir: localeDir,
      route(pathname: string) {
        return localeRoute(current(), pathname)
      },
      consoleRoute(pathname: string) {
        return localeConsoleRoute(current(), pathname)
      },
      setLocale(_next: Locale) {},
      clear() {
        if (typeof document !== "object") return
        document.cookie = clearCookie()
      },
    }
  },
})
