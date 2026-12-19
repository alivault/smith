import { renderToStaticMarkup } from "react-dom/server.browser"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"

/**
 * Markdown as plain HTML for the clipboard: GitHub Markdown (tables, task
 * lists, strikethrough), no raw HTML from the source, no classes or styles.
 * A soft line break stays a space, as in any Markdown renderer.
 */
export function markdownToHtml(markdown: string) {
  const body = renderToStaticMarkup(
    <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
  )
  // The charset keeps quotes and dashes ("Dev’s") right in apps that read
  // the HTML as Latin-1.
  return `<meta charset="utf-8">${body}`
}
