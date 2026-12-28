import type { MouseEvent } from "react"

import {
  clickedConversationLink,
  isPlainClick,
} from "@/features/smith/conversation-dev-link"
import type { GitHubItem } from "@/features/smith/right-sidebar-prs-data"
import type { GhRepo } from "@/lib/smith/api"

/**
 * The pull request or issue of a link, when it is of this repository. The
 * GitHub tab shows only the repository of the agent's folder. A link to one
 * commit of a pull request is not one: the tab has no page for it.
 */
export function conversationGitHubItem(
  href: string,
  repo: GhRepo | undefined
): GitHubItem | undefined {
  if (!repo?.available) return
  const url = URL.parse(href)
  const base = URL.parse(repo.url)
  if (!url || !base || url.origin !== base.origin) return
  const root = `${base.pathname.replace(/\/+$/, "")}/`
  if (!url.pathname.toLowerCase().startsWith(root.toLowerCase())) return
  const match =
    /^(?:pull\/(\d+)(?:\/(?:files|changes|commits|checks))?|issues\/(\d+))\/?$/.exec(
      url.pathname.slice(root.length)
    )
  if (!match) return
  return match[1]
    ? { kind: "pr", number: Number(match[1]) }
    : { kind: "issue", number: Number(match[2]) }
}

/**
 * A plain click on such a link opens it in the GitHub tab. Another click
 * (with Command, or the middle button) and other links go to the browser.
 */
export function openConversationGitHubLink(
  event: MouseEvent,
  repo: GhRepo | undefined,
  open: (item: GitHubItem) => void
) {
  const link = isPlainClick(event) ? clickedConversationLink(event) : undefined
  const item =
    link && conversationGitHubItem(link.getAttribute("href") ?? "", repo)
  if (!item) return
  event.preventDefault()
  open(item)
}
