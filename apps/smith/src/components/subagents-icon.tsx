import { createLucideIcon } from "lucide-react"

/**
 * Lucide's `folder-tree` with a small `bot` in place of each folder. The eyes
 * are thinner than the other lines, so they stay open at 16 px.
 */
export const SubagentsIcon = createLucideIcon("subagents", [
  ["path", { d: "M3 5a2 2 0 0 0 2 2h3", key: "branch" }],
  ["path", { d: "M3 3v13.5a2 2 0 0 0 2 2h3", key: "trunk" }],
  ["path", { d: "M16.5 4V2", key: "antenna-1" }],
  [
    "rect",
    { x: "11.5", y: "4", width: "10", height: "6", rx: "1.5", key: "head-1" },
  ],
  ["path", { d: "M14.6 6.5v1M18.4 6.5v1", strokeWidth: "1.5", key: "eyes-1" }],
  ["path", { d: "M16.5 15.5v-2", key: "antenna-2" }],
  [
    "rect",
    {
      x: "11.5",
      y: "15.5",
      width: "10",
      height: "6",
      rx: "1.5",
      key: "head-2",
    },
  ],
  ["path", { d: "M14.6 18v1M18.4 18v1", strokeWidth: "1.5", key: "eyes-2" }],
])
