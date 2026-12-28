/** Text for one line, without the usual Markdown marks. */
export function plainPreview(text: string) {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/^#{1,6} /, "")
    .trim()
}
