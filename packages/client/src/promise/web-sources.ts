export type SourceResult = {
  url: string
  title?: string
  /** The hostname without `www.`, as shown and as the letter tile's seed. */
  site: string
  /** The full hostname, where its favicon lives. */
  host: string
}

// The websearch tool keeps its structured results out of the message and writes each one as a `## [title](url)`
// heading in its text content (packages/core/src/tool/plugin/websearch.ts); a result without a title repeats its URL.
export function webSearchResults(text: string) {
  return text.split("\n").flatMap((line): SourceResult[] => {
    if (!line.startsWith("## [") || !line.endsWith(")")) return []

    const split = line.lastIndexOf("](")

    if (split < 4) return []

    const result = webSource(line.slice(split + 2, -1))

    if (!result) return []

    const title = line.slice(4, split).trim()

    return [{ ...result, title: title && title !== result.url ? title : undefined }]
  })
}

export function webSource(url: string): SourceResult | undefined {
  if (!URL.canParse(url)) return undefined

  const parsed = new URL(url)

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined

  return { url, host: parsed.hostname, site: parsed.hostname.replace(/^www\./, "") }
}

// One source per page: the scheme, `www.`, a trailing slash and the fragment don't make another.
export function webSourceIdentity(url: string) {
  const parsed = new URL(url)

  return `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`
}
