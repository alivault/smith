import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import { plainWords } from "@/lib/smith/plain-words"
import { agentListEntryKey } from "@/lib/smith"
import { pinId } from "@/features/smith/agent-rows"
import { hasLiveJob } from "@/features/smith/agent-status"
import type {
  MachineAgentSummary,
  MachineInfo,
} from "@/features/smith/machine-store"

export type OverviewStatus =
  | "asks"
  | "working"
  | "waiting"
  | "unread"
  | "job"
  | "done"

export type OverviewNode = {
  key: string
  kind: "agent" | "job" | "more" | "draft"
  machineId: string
  agentId: string
  jobId?: string
  title: string
  text: string
  status: OverviewStatus
  time?: number
  waiting?: string
  agent: MachineAgentSummary
  project: string
  machineLabel: string
  isInOtherProject: boolean
  children: Array<OverviewNode>
}

export const MAX_FINISHED_SUBAGENTS = 8

type MachineSource = Pick<
  MachineInfo,
  "id" | "label" | "enabled" | "state" | "summary"
>

export function overviewNodeKey(machineId: string, agentId: string) {
  return `${machineId}/${agentId}`
}

export function overviewNodeKeyOfReference(
  machineId: string,
  reference: string
) {
  const remote = /^([^:/]+):(.+)$/.exec(reference)
  return remote
    ? overviewNodeKey(remote[1]!, remote[2]!)
    : overviewNodeKey(machineId, reference)
}

function statusOf(agent: MachineAgentSummary, isRoot: boolean): OverviewStatus {
  if (agent.needsInput) return "asks"
  if (agent.busy) return "working"
  if (agent.waiting) return "waiting"
  if (agent.unread && isRoot) return "unread"
  return hasLiveJob(agent.jobs) ? "job" : "done"
}

type Built = { node: OverviewNode; isActive: boolean }

function createdOrder(agentId: string) {
  return Number(/\d+/.exec(agentId)?.[0] ?? 0)
}

function machineTrees(machine: MachineSource, pinnedIds: ReadonlySet<string>) {
  const agents = machine.summary?.agents ?? []
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const childrenOf = new Map<string, Array<MachineAgentSummary>>()
  const roots: Array<MachineAgentSummary> = []
  for (const agent of agents) {
    if (agent.parent && agent.parent !== agent.id && byId.has(agent.parent))
      childrenOf.set(agent.parent, [
        ...(childrenOf.get(agent.parent) ?? []),
        agent,
      ])
    else roots.push(agent)
  }

  const machineLabel = machine.id === LOCAL_MACHINE_ID ? "" : machine.label
  const build = (agent: MachineAgentSummary, parentProject?: string): Built => {
    const isRoot = parentProject === undefined
    const project = agent.project || agent.cwd
    const status = statusOf(agent, isRoot)
    const jobs: Array<OverviewNode> = (agent.jobs ?? [])
      .filter((job) => job.state !== "failed")
      .map((job) => ({
        key: `${overviewNodeKey(machine.id, agent.id)}/job/${job.id}`,
        kind: "job",
        machineId: machine.id,
        agentId: agent.id,
        title: job.name,
        text: "",
        status: job.state === "input" ? "asks" : "job",
        jobId: job.id,
        agent,
        project,
        machineLabel,
        isInOtherProject: false,
        children: [],
      }))
    const built = (childrenOf.get(agent.id) ?? [])
      .toSorted((left, right) => createdOrder(left.id) - createdOrder(right.id))
      .map((child) => build(child, project))
    const finished = built
      .filter(({ isActive }) => !isActive)
      .toSorted((left, right) => (right.node.time ?? 0) - (left.node.time ?? 0))
    const hidden = new Set(finished.slice(MAX_FINISHED_SUBAGENTS))
    const more: Array<OverviewNode> =
      hidden.size > 0
        ? [
            {
              key: `${overviewNodeKey(machine.id, agent.id)}/more`,
              kind: "more",
              machineId: machine.id,
              agentId: agent.id,
              title: `${hidden.size} more finished`,
              text: "",
              status: "done",
              agent,
              project,
              machineLabel,
              isInOtherProject: false,
              children: [],
            },
          ]
        : []
    const node: OverviewNode = {
      key: overviewNodeKey(machine.id, agent.id),
      kind: "agent",
      machineId: machine.id,
      agentId: agent.id,
      title: agent.title,
      text: plainWords(
        (agent.needsInput && agent.question) || agent.lastMessagePreview || ""
      ),
      status,
      time:
        (agent.busy ? agent.turnStartedAt : undefined) ?? agent.lastMessageAt,
      ...(agent.waiting ? { waiting: agent.waiting } : {}),
      agent,
      project,
      machineLabel,
      isInOtherProject: !isRoot && project !== parentProject,
      children: [
        ...jobs,
        ...built.filter((child) => !hidden.has(child)).map(({ node }) => node),
        ...more,
      ],
    }
    const pin = pinId({
      machineId: machine.id,
      key: agentListEntryKey({ path: `smith:${agent.id}` }),
    })
    const isActive =
      status !== "done" ||
      pinnedIds.has(pin) ||
      built.some((child) => child.isActive)
    return { node, isActive }
  }

  return roots
    .map((agent) => build(agent))
    .filter(({ isActive }) => isActive)
    .map(({ node }) => node)
}

const STATUS_ORDER: Record<OverviewStatus, number> = {
  asks: 0,
  working: 1,
  waiting: 2,
  job: 3,
  done: 4,
  unread: 5,
}

const RESTING_ORDER = 6

function isResting(node: OverviewNode): boolean {
  return node.status === "done" && node.children.every(isResting)
}

function orderOf(node: OverviewNode) {
  return isResting(node) ? RESTING_ORDER : STATUS_ORDER[node.status]
}

export function overviewForest(
  machines: ReadonlyArray<MachineSource>,
  pinnedIds: ReadonlySet<string> = new Set()
): Array<OverviewNode> {
  return machines
    .filter((machine) => machine.enabled && machine.state === "online")
    .flatMap((machine) => machineTrees(machine, pinnedIds))
    .toSorted(
      (left, right) =>
        orderOf(left) - orderOf(right) || (right.time ?? 0) - (left.time ?? 0)
    )
}

export type NewAgentDraft = {
  machineId: string
  machineLabel: string
  project: string
  text: string
}

export function overviewDraftKey(machineId: string, project: string) {
  return `${machineId}/draft/${project}`
}

export function overviewDraftNode({
  machineId,
  machineLabel,
  project,
  text,
}: NewAgentDraft): OverviewNode {
  const title = plainWords(text)
  return {
    key: overviewDraftKey(machineId, project),
    kind: "draft",
    machineId,
    agentId: "",
    title,
    text: "Draft. Not sent yet.",
    status: "done",
    agent: {
      id: "",
      title,
      cwd: project,
      project,
      busy: false,
      needsInput: false,
    },
    project,
    machineLabel,
    isInOtherProject: false,
    children: [],
  }
}

export function nodesWithStatus(
  forest: ReadonlyArray<OverviewNode>,
  status: OverviewStatus
): Array<OverviewNode> {
  return forest.flatMap((node) => [
    ...(node.status === status ? [node] : []),
    ...nodesWithStatus(node.children, status),
  ])
}

export type OverviewCounts = {
  working: number
  asks: number
  unread: number
  jobs: number
}

export function overviewCounts(
  forest: ReadonlyArray<OverviewNode>
): OverviewCounts {
  const counts = { working: 0, asks: 0, unread: 0, jobs: 0 }
  const visit = (node: OverviewNode) => {
    if (node.status === "asks") counts.asks += 1
    else if (node.status === "working") counts.working += 1
    else if (node.status === "unread") counts.unread += 1
    if (node.kind === "job") counts.jobs += 1
    node.children.forEach(visit)
  }
  forest.forEach(visit)
  return counts
}
