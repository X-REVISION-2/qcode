import {
  migrateV1,
  migrateV1NewDesigns,
  parseThemeDocument,
  type ThemeDocument,
  type ModeDefinition,
} from "@opencode/theme/tui"
import { resolveThemeColors } from "./resolve"
import { DEFAULT_THEMES, type Theme, type ThemeV1Json } from "./v1"
import opencodeClassic from "./assets/v2/opencode-classic.json" with { type: "json" }
import opencode from "./assets/v2/opencode.json" with { type: "json" }

export { DEFAULT_THEMES, type Theme, type ThemeV1Json } from "./v1"

export type ThemeDocumentSource = Record<string, unknown>

let customThemes: Record<string, ThemeDocumentSource> = {}
let systemTheme: ThemeDocumentSource | undefined
const listeners = new Set<(themes: Record<string, ThemeDocumentSource>) => void>()
const parsed = { current: new WeakMap<object, ThemeDocument>(), newDesigns: new WeakMap<object, ThemeDocument>() }
type BothModes = ThemeDocument & {
  readonly light: ModeDefinition
  readonly dark: ModeDefinition
}
export const DEFAULT_THEME_NAME = "qcode"

let qcodeTheme: BothModes | undefined
let opencodeTheme: BothModes | undefined
let glacierTheme: BothModes | undefined
let opencodeClassicTheme: BothModes | undefined

export function getQcodeTheme() {
  qcodeTheme ??= parseThemeDocument(
    {
      ...opencode,
      base: {
        ...opencode.base,
        categorical: ["orange", "blue", "green", "purple", "red"],
        markdown: { ...opencode.base.markdown, heading: "$hue.accent.400" },
      },
      light: {
        ...opencode.light,
        hue: {
          ...opencode.light.hue,
          orange: { ...opencode.light.hue.orange, "400": "#9c4819" },
          accent: "$hue.orange",
          interactive: "$hue.orange",
        },
        markdown: { ...opencode.light.markdown, heading: "$hue.accent.400" },
      },
      dark: {
        ...opencode.dark,
        hue: {
          ...opencode.dark.hue,
          orange: { ...opencode.dark.hue.orange, "200": "#d5ad91", "400": "#ff9d54" },
          accent: "$hue.orange",
          interactive: "$hue.orange",
        },
      },
    },
    DEFAULT_THEME_NAME,
  ) as BothModes
  return qcodeTheme
}

export function getGlacierTheme() {
  glacierTheme ??= parseThemeDocument(
    {
      ...opencode,
      dark: {
        ...opencode.dark,
        hue: {
          ...opencode.dark.hue,
          gray: {
            "100": "#eef7ff",
            "200": "#b2c9de",
            "300": "#7994ad",
            "400": "#4b647f",
            "500": "#314766",
            "600": "#223650",
            "700": "#16273e",
            "800": "#101e31",
            "900": "#0a1526",
          },
          blue: { ...opencode.dark.hue.blue, "400": "#82d5ff", "500": "#4287b4" },
          purple: { ...opencode.dark.hue.purple, "400": "#b7a0ff" },
        },
        syntax: {
          ...opencode.base.syntax,
          keyword: "#b7a0ff",
          function: "#82d5ff",
          comment: "#7994ad",
          variable: "#e2aaf0",
          type: "#a3c9ff",
          string: "#a4e1bb",
          punctuation: "#d5e7f7",
        },
      },
    },
    "glacier",
  ) as BothModes
  return glacierTheme
}

/** The upstream "opencode" theme. */
export function getOpenCodeTheme() {
  opencodeTheme ??= parseThemeDocument(opencode, "opencode") as BothModes
  return opencodeTheme
}

/** The previous "opencode" theme, offered as "opencode-classic". */
export function getOpenCodeClassicTheme() {
  opencodeClassicTheme ??= parseThemeDocument(opencodeClassic, "opencode-classic") as BothModes
  return opencodeClassicTheme
}

function listThemes(): Record<string, ThemeDocumentSource> {
  // Priority: defaults < custom files < generated system.
  const themes: Record<string, ThemeDocumentSource> = {
    ...DEFAULT_THEMES,
    [DEFAULT_THEME_NAME]: getQcodeTheme(),
    opencode: getOpenCodeTheme(),
    glacier: getGlacierTheme(),
    "opencode-classic": getOpenCodeClassicTheme(),
    ...customThemes,
  }
  return {
    ...themes,
    system: systemTheme ?? themes.system ?? themes[DEFAULT_THEME_NAME],
  }
}

function syncThemes() {
  const themes = listThemes()
  for (const listener of listeners) listener(themes)
}

export function allThemes() {
  return listThemes()
}

export function isThemeSource(source: unknown): source is ThemeDocumentSource {
  if (typeof source !== "object" || source === null || Array.isArray(source)) return false
  return "theme" in source || "base" in source
}

export function parseTheme(source: ThemeDocumentSource, name = "theme", options: { newDesigns?: boolean } = {}) {
  const cache = options.newDesigns ? parsed.newDesigns : parsed.current
  const cached = cache.get(source)
  if (cached) return cached

  const migrate = options.newDesigns ? migrateV1NewDesigns : migrateV1
  const document = "theme" in source ? migrate(source as ThemeV1Json) : parseThemeDocument(source, name)

  cache.set(source, document)
  return document
}

export function subscribeThemes(listener: (themes: Record<string, ThemeDocumentSource>) => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setCustomThemes(themes: Record<string, unknown>) {
  customThemes = Object.fromEntries(
    Object.entries(themes).filter((entry): entry is [string, ThemeDocumentSource] => isThemeSource(entry[1])),
  )
  syncThemes()
}

export function setSystemTheme(theme: ThemeDocumentSource | undefined) {
  systemTheme = theme
  syncThemes()
}

export function hasTheme(name: string) {
  if (!name) return false
  return allThemes()[name] !== undefined
}

export function resolveTheme(theme: ThemeV1Json, mode: "dark" | "light"): Theme {
  const resolved = resolveThemeColors(theme, mode)
  return {
    ...resolved.theme,
    _hasSelectedListItemText: resolved.hasSelectedListItemText,
    thinkingOpacity: resolved.thinkingOpacity,
  }
}
