export const mlxRepository = /^mlx-community\/[a-z\d][a-z\d._-]*$/i
export const mlxPort = 52881

export async function listMLXModels(query: string, signal: AbortSignal) {
  const url = new URL("https://huggingface.co/api/models")
  url.search = new URLSearchParams({
    author: "mlx-community",
    search: query,
    sort: "downloads",
    direction: "-1",
    limit: "60",
    full: "true",
  }).toString()

  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Hugging Face returned HTTP ${response.status}.`)
  const body: unknown = await response.json()
  if (!Array.isArray(body)) throw new Error("Hugging Face returned an unexpected catalog.")
  const ids = body.flatMap((row: unknown) => {
    if (!row || typeof row !== "object" || !("id" in row)) return []
    if (typeof row.id !== "string" || !mlxRepository.test(row.id)) return []
    if (("gated" in row && row.gated) || ("private" in row && row.private)) return []
    return [row.id]
  })
  return [...new Set(ids)]
}
