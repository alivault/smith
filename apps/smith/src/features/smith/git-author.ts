const GITHUB_NOREPLY_EMAIL =
  /^(?:(\d+)\+)?([a-z\d](?:[a-z\d-]*[a-z\d])?(?:\[bot\])?)@users\.noreply\.github\.com$/i

export function gitHubNoreplyUser(email: string) {
  const match = GITHUB_NOREPLY_EMAIL.exec(email.trim())
  if (!match) return null
  return { id: match[1] ?? "", login: match[2]! }
}

export function gitAuthorAvatarUrl(email: string, size = 64) {
  const value = email.trim()
  if (!value || !value.includes("@")) return null
  const user = gitHubNoreplyUser(value)
  if (user?.id)
    return `https://avatars.githubusercontent.com/u/${user.id}?s=${size}`
  if (user)
    return `https://avatars.githubusercontent.com/${encodeURIComponent(user.login)}?s=${size}`
  return `https://avatars.githubusercontent.com/u/e?email=${encodeURIComponent(value)}&s=${size}`
}

function firstLetter(word: string) {
  return Array.from(word).find((character) => /[\p{L}\p{N}]/u.test(character))
}

export function gitAuthorInitials(name: string, email = "") {
  const words = name
    .trim()
    .split(/[\s._-]+/)
    .map(firstLetter)
    .filter((letter): letter is string => Boolean(letter))
  if (words.length > 1)
    return `${words[0]}${words[words.length - 1]}`.toUpperCase()
  if (words.length === 1) return words[0]!.toUpperCase()
  const fromEmail = firstLetter(email.split("@")[0] ?? "")
  return fromEmail ? fromEmail.toUpperCase() : "?"
}

export const GIT_AUTHOR_COLORS = [
  "#0284c7",
  "#db2777",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#0d9488",
  "#4f46e5",
  "#e11d48",
  "#ea580c",
  "#2563eb",
] as const

function hashString(value: string) {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export function gitAuthorColor(name: string, email = "") {
  const key = (email.trim() || name.trim()).toLowerCase()
  return GIT_AUTHOR_COLORS[hashString(key) % GIT_AUTHOR_COLORS.length]!
}

const failedAvatarUrls = new Set<string>()

export function gitAuthorAvatarFailed(url: string) {
  return failedAvatarUrls.has(url)
}

export function markGitAuthorAvatarFailed(url: string) {
  failedAvatarUrls.add(url)
}
