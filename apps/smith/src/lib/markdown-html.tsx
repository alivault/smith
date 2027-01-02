import { renderToStaticMarkup } from "react-dom/server.browser"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"

export function markdownToHtml(markdown: string) {
  const body = renderToStaticMarkup(
    <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
  )
  return `<meta charset="utf-8">${body}`
}
