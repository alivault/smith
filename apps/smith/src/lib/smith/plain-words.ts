export function plainWords(markdown: string) {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]+)\](\([^)]*\)?)?/g, "$1")
    .replace(/^\s*(#+|[-*>]|\d+\.)\s+/gm, "")
    .replace(/\*+|~~|`+/g, "")
    .replace(/(^|\W)_+(?=\S)|_+(?=\W|$)/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}
