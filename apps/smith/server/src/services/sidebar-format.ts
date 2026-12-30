import { basename } from "node:path"

import type { SidebarListResult, SidebarResult } from "./sidebar.ts"

export function formatSidebarList(result: SidebarListResult) {
  if (result.projects.length === 0 && result.pinned.length === 0)
    return "The sidebar has no projects."
  const lines = result.projects.map((project) => {
    const counts = [
      `${project.agents} agent${project.agents === 1 ? "" : "s"}`,
      ...(project.running ? [`${project.running} running`] : []),
      ...(project.waiting ? [`${project.waiting} waiting for the user`] : []),
    ].join(", ")
    return `${project.position}. ${project.label}  ${project.path}${project.collapsed ? "  (collapsed)" : ""}  ${counts}`
  })
  if (result.pinned.length > 0) {
    lines.push("", "Pinned:")
    for (const pin of result.pinned)
      lines.push(
        `- ${pin.agentId ?? pin.key}${pin.title ? `: ${pin.title}` : " (not found)"}${pin.project ? ` (${basename(pin.project)})` : ""}`
      )
  }
  return lines.join("\n")
}

export function formatSidebarResult(result: SidebarResult) {
  return result.action === "list" ? formatSidebarList(result) : result.message
}
