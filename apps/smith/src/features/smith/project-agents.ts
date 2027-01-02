import {
  agentRowKey,
  orderPins,
  type AgentRowSource,
} from "@/features/smith/agent-rows"
import { agentPromptTime } from "@/features/smith/agent-order"
import {
  agentStatusGroup,
  type AgentStatusGroup,
} from "@/features/smith/agent-status"
import {
  formatDisplayPath,
  formatFolderName,
} from "@/features/smith/app-shell-common"
import { searchScore } from "@/features/smith/search-rank"
import type { AgentListEntry } from "@/lib/smith/api"
import { isNoProject, NO_PROJECT } from "@/lib/smith/no-project"
import { plainWords } from "@/lib/smith/plain-words"

export type ProjectMark = Pick<
  AgentListEntry,
  "needsInput" | "streaming" | "unread" | "waiting"
>

export type ProjectSummary = {
  mainKey?: string
  asker?: { key: string; question: string }
  lastAt: number
  lastText: string
  mark: ProjectMark
  workingSubagents: number
}

type ProjectOrder = Pick<AgentRowSource, "pinnedKeys"> & {
  pinOrder: ReadonlyArray<string>
}

const LIVE: ReadonlySet<AgentStatusGroup> = new Set([
  "waiting",
  "working",
  "pending",
])

export const OTHER_AGENTS_SHOWN = 8

export function agentTime(entry: AgentListEntry) {
  const time = new Date(entry.lastMessageAt || entry.modified || 0).getTime()
  return Number.isFinite(time) ? time : 0
}

export function canBeMainAgent(entry: AgentListEntry) {
  return !entry.parent && !entry.optimistic && !isNoProject(entry.cwd)
}

export function projectOfAgent(
  { projectByKey, tree }: Pick<AgentRowSource, "projectByKey" | "tree">,
  key: string
) {
  return projectByKey.get(agentRowKey(tree, key))
}

export function mainAgentKeys(
  source: AgentRowSource,
  pinOrder: ReadonlyArray<string>
) {
  const mains = new Map<string, string>()
  const add = (key: string) => {
    const project = source.projectByKey.get(key)
    if (project && project !== NO_PROJECT && !mains.has(project))
      mains.set(project, key)
  }
  for (const [key, entry] of source.entries)
    if (entry.main && !entry.parent) add(key)
  const pins = source.pinnedKeys.flatMap((key) => {
    const entry = source.entries.get(key)
    return entry && !entry.parent ? [{ machineId: source.machineId, key }] : []
  })
  for (const { key } of orderPins(pins, pinOrder)) add(key)
  return mains
}

function emptySummary(): ProjectSummary {
  return { lastAt: 0, lastText: "", mark: {}, workingSubagents: 0 }
}

function addToSummary(
  summary: ProjectSummary,
  key: string,
  entry: AgentListEntry,
  isSubagent: boolean
) {
  const status = agentStatusGroup(entry)
  const { mark } = summary
  if (status === "waiting") {
    mark.needsInput = true
    if (!summary.asker || key === summary.mainKey)
      summary.asker = { key, question: entry.question ?? "" }
  }
  if (status === "working") {
    mark.streaming = true
    if (isSubagent) summary.workingSubagents += 1
  }
  if (status === "done") mark.unread = true
  if (status === "pending") mark.waiting ??= entry.waiting
  const at = agentTime(entry)
  if (isSubagent || at < summary.lastAt) return
  summary.lastAt = at
  summary.lastText = entry.lastMessagePreview?.trim() ?? ""
}

export function summarizeProjects(
  source: AgentRowSource,
  pinOrder: ReadonlyArray<string>
): ReadonlyMap<string, ProjectSummary> {
  const summaries = new Map<string, ProjectSummary>()
  for (const [project, mainKey] of mainAgentKeys(source, pinOrder))
    summaries.set(project, { ...emptySummary(), mainKey })
  for (const [key, entry] of source.entries) {
    const project = projectOfAgent(source, key)
    if (!project || project === NO_PROJECT) continue
    const summary = summaries.get(project) ?? emptySummary()
    summaries.set(project, summary)
    addToSummary(summary, key, entry, source.tree.parentByKey.has(key))
  }
  for (const { mark } of summaries.values())
    if (mark.unread) delete mark.waiting
  return summaries
}

const summaryCache = new WeakMap<
  AgentRowSource["entries"],
  ProjectOrder & { summaries: ReadonlyMap<string, ProjectSummary> }
>()

export function projectSummaries(
  source: AgentRowSource,
  pinOrder: ReadonlyArray<string>
) {
  const { entries, pinnedKeys } = source
  const cached = summaryCache.get(entries)
  if (cached?.pinnedKeys === pinnedKeys && cached.pinOrder === pinOrder)
    return cached.summaries
  const summaries = summarizeProjects(source, pinOrder)
  summaryCache.set(entries, { pinnedKeys, pinOrder, summaries })
  return summaries
}

export function projectAgentLists(
  source: AgentRowSource,
  project: string,
  { mainKey, older }: { mainKey: string | undefined; older: number }
) {
  const subagents: Array<{ key: string; time: number }> = []
  const others: Array<{ key: string; time: number; live: boolean }> = []
  for (const [key, entry] of source.entries) {
    if (key === mainKey || projectOfAgent(source, key) !== project) continue
    const isLive = LIVE.has(agentStatusGroup(entry))
    if (source.tree.parentByKey.has(key)) {
      if (isLive) subagents.push({ key, time: agentTime(entry) })
    } else
      others.push({
        key,
        time: agentPromptTime(entry),
        live: isLive || Boolean(entry.unread),
      })
  }
  const newest = <Row extends { time: number }>(rows: Array<Row>) =>
    rows.sort((left, right) => right.time - left.time)
  const limit = OTHER_AGENTS_SHOWN + older
  const shown = newest(others).filter(
    ({ live }, index) => live || index < limit
  )
  return {
    subagents: newest(subagents).map(({ key }) => key),
    others: shown.map(({ key }) => key),
    olderCount: others.length - shown.length,
  }
}

export type ProjectRow = ProjectSummary & {
  machineId: string
  project: string
  title: string
  text: string
  folder?: string
}

function withFolderOfNamesakes(rows: Array<ProjectRow>) {
  const nameOf = ({ machineId, title }: ProjectRow) => `${machineId}\n${title}`
  const counts = new Map<string, number>()
  for (const row of rows)
    counts.set(nameOf(row), (counts.get(nameOf(row)) ?? 0) + 1)
  return rows.map((row) =>
    (counts.get(nameOf(row)) ?? 0) > 1
      ? { ...row, folder: formatDisplayPath(row.project) }
      : row
  )
}

export function projectRows(
  sources: ReadonlyArray<AgentRowSource & { projects: ReadonlyArray<string> }>,
  pinOrder: ReadonlyArray<string>
): Array<ProjectRow> {
  const rows = sources.flatMap((source) => {
    const summaries = projectSummaries(source, pinOrder)
    return source.projects.map((project) => {
      const summary = summaries.get(project) ?? emptySummary()
      const main = summary.mainKey && source.entries.get(summary.mainKey)
      return {
        ...summary,
        machineId: source.machineId,
        project,
        title: (main && main.title) || formatFolderName(project),
        text: plainWords(summary.asker?.question || summary.lastText),
      }
    })
  })
  return withFolderOfNamesakes(rows).sort(
    (left, right) => right.lastAt - left.lastAt
  )
}

export function searchProjects(rows: Array<ProjectRow>, query: string) {
  if (!query.trim()) return rows
  return rows
    .map((row) => ({
      row,
      score: searchScore({ title: row.title, keywords: [row.project] }, query),
    }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .map(({ row }) => row)
}
