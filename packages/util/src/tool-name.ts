/**
 * A tool call by a name that no tool answers to. Models occasionally invent a name, or garble one
 * they were shown; these helpers turn that into a correction or an error the model can recover from.
 */

const fold = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "")

/**
 * The tool the model most likely meant, for a name that is not registered: the same name ignoring
 * case and separators, the same name with its namespace dropped, or a one-or-two character typo
 * with no equally close alternative. Undefined when no candidate is a confident match.
 */
export function repairToolName(requested: string, available: Iterable<string>) {
  const names = [...new Set(available)]
  const wanted = fold(requested)
  if (wanted === "" || names.includes(requested)) return undefined

  const same = names.filter((name) => fold(name) === wanted)
  if (same.length === 1) return same[0]

  // A model sometimes drops the namespace: "tabs.open" for "browser.tabs.open".
  const suffix = requested.includes(".") ? names.filter((name) => fold(name).endsWith(wanted)) : []
  if (suffix.length === 1) return suffix[0]

  const closest = nearest(requested, names)
  const typos = requested.length < 4 ? 0 : requested.length < 6 ? 1 : 2
  if (!closest || closest.distance === 0 || closest.distance > typos) return undefined
  return closest.distance < closest.next ? closest.name : undefined
}

/**
 * What the model is told when its call named no available tool. The names it can call are listed
 * so a model that lost track — a local model with a weak chat template, most of all — can correct
 * itself in the same turn instead of stopping and asking the user what to do.
 */
export function unavailableToolMessage(requested: string, available: Iterable<string>) {
  const names = [...new Set(available)].sort()
  if (names.length === 0)
    return `No tool named "${requested}" is currently available, and this request offers no tools. Answer with text only.`
  const closest = nearest(requested, names)
  const suggestion = closest && closest.distance <= suggestionLimit(requested) ? ` Did you mean "${closest.name}"?` : ""
  const listed = names.slice(0, 50).join(", ") + (names.length > 50 ? `, and ${names.length - 50} more` : "")
  return `No tool named "${requested}" is currently available.${suggestion} Available tools: ${listed}. Use one of these tools to continue the task; do not stop or ask the user what to do next.`
}

function suggestionLimit(requested: string) {
  return Math.max(2, Math.floor(requested.length / 2))
}

const nearest = (requested: string, names: ReadonlyArray<string>) => {
  const wanted = fold(requested)
  const scored = names
    .map((name) => ({ name, distance: editDistance(wanted, fold(name)) }))
    .sort((left, right) => left.distance - right.distance || left.name.localeCompare(right.name))
  const [closest, runnerUp] = scored
  return closest && { ...closest, next: runnerUp?.distance ?? Number.POSITIVE_INFINITY }
}

const editDistance = (a: string, b: string) => {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    previous = current
  }
  return previous[b.length]
}
