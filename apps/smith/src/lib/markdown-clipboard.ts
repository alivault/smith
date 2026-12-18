import { copyTextToClipboard } from "@/lib/clipboard"
import { unwrapMarkdown } from "@/lib/markdown-unwrap"

/**
 * Copy Markdown so that it pastes well in two kinds of apps:
 *
 * - `text/plain` is the Markdown with each paragraph and list item on one
 *   line (`unwrapMarkdown`). Apps that read plain text keep each line break
 *   as a hard break.
 * - `text/html` is the rendered Markdown, for rich text apps such as Slack,
 *   Notion, Mail, or Google Docs. They read the HTML first. Pasted as plain
 *   text, Slack keeps each line break of the source as a hard break, and in
 *   a list item it joins two wrapped lines with no space ("test.Production").
 *   In HTML, a line break inside a paragraph is only a space.
 *
 * The renderer loads on the first copy (`markdown-html.tsx`). The clipboard
 * write starts in the click and takes the HTML as a promise, as Safari asks.
 */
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
    // A browser that refuses the HTML still gets the Markdown.
    await copyTextToClipboard(text)
  }
}
