// Shared, local pattern matcher for draft checks and scrubbed exports. Findings never contain values.
const patterns: [string, RegExp][] = [
  ["Private key", /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/g],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g],
  ["AWS access key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ["API token", /\b(?:sk-(?:proj-|live-)?[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{15,})\b/g],
  [
    "Potential credential assignment",
    /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization)\s*[:=]\s*["']?(?:Bearer\s+)?[A-Za-z0-9_./+~!@$%^-]{12,}["']?/gi,
  ],
]

export function secretKinds(text: string): string[] {
  return patterns
    .filter(([, pattern]) => new RegExp(pattern.source, pattern.flags.replace("g", "")).test(text))
    .map(([kind]) => kind)
}

export function scrubSecrets(text: string) {
  const withoutKeys = text.replace(
    /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z ]+ )?PRIVATE KEY-----|$)/g,
    "[REDACTED PRIVATE KEY]",
  )
  return patterns.reduce((value, [kind, pattern]) => value.replace(pattern, `[REDACTED ${kind}]`), withoutKeys)
}

export function scrubPaths(text: string) {
  return text.replace(
    /\b[A-Za-z]:\\(?:[^\s<>"'`|]+\\)*[^\s<>"'`|]+|(?:file:\/\/)?\/(?:Users|home|Volumes|private|tmp|var|mnt|opt)\/[^\s<>"'`]+/g,
    "[REDACTED PATH]",
  )
}
