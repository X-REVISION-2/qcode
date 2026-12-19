import type { Locale } from "~/lib/language"
import type { Table } from "~/i18n"
import { dict } from "./en"

// Kept as a table for the static client; English is the site's only language.
export const tables = {
  en: async () => ({ all: async () => ({ default: { dict, content: {}, same: [] } }) }),
} as unknown as Record<Locale, () => Promise<Table>>
