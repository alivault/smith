import { copyTextToClipboard } from "@/lib/clipboard"
import { unwrapMarkdown } from "@/lib/markdown-unwrap"

export async function copyMarkdownToClipboard(markdown: string) {
  const text = unwrapMarkdown(markdown)
  if (
    !window.isSecureContext ||
    typeof ClipboardItem === "undefined" ||
    !navigator.clipboard?.write
  ) {
    await copyTextToClipboard(text)
    return
  }
  const html = import("@/lib/markdown-html").then(({ markdownToHtml }) =>
    markdownToHtml(markdown)
  )
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": html.then(
          (value) => new Blob([value], { type: "text/html" })
        ),
      }),
    ])
  } catch {
    await copyTextToClipboard(text)
  }
}
