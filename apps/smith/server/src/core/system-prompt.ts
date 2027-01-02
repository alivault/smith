import type { Context } from "@earendil-works/chord/context"
import {
  getCurrentSystemMessage,
  getCurrentTools,
  getSystemMessageText,
  toToolDeclaration,
  type Message,
  type Tool,
} from "@earendil-works/pi-ai"
import type {
  Agent,
  DocumentReader,
  PromptInput,
} from "@earendil-works/pi-durable"

import type { PiResources } from "./resources.ts"

export const SYSTEM_PROMPT_KIND = "system_prompt"

const INSTRUCTIONS_KEY = "instructions"

export type SystemPromptFile = { path: string; scope: "global" | "project" }

export type SystemPromptSection = {
  id: string
  extension?: string
  title: string
  source?: string
  files?: SystemPromptFile[]
  text: string
  tagged: boolean
}

export type SystemPrompt = {
  cwd: string
  sent: boolean
  updates: number
  sections: SystemPromptSection[]
  text: string
  tools: Tool[]
  deferred: string[]
}

const TITLES: Record<string, string> = {
  preamble: "Base prompt",
  rules: "Rules",
  main_agent: "Main agent",
  addendum: "Added to the base prompt",
  project_context: "Project context",
  skills: "Skills",
  cwd: "Working directory",
  [INSTRUCTIONS_KEY]: "Agent instructions",
  codemode: "Code mode",
  todo: "Todo list",
  project_jobs: "Project jobs",
}

export function titleOf(key: string) {
  return (
    TITLES[key] ??
    key
      .split(/[_-]+/)
      .filter(Boolean)
      .map((word, index) =>
        index === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word
      )
      .join(" ")
  )
}

export function sectionExtension(agent: Agent, key: string) {
  if (key === INSTRUCTIONS_KEY && agent.instructions !== undefined)
    return undefined
  let found: string | undefined
  for (const extension of agent.extensions) {
    if (
      extension.sections?.some((section) => section.key === key) ||
      extension.wraps?.some((wrap) => "section" in wrap && wrap.section === key)
    )
      found = extension.name
  }
  return found
}

function tagged(key: string, text: string, tag: boolean | undefined) {
  return tag === false ? text : `<${key}>\n${text}\n</${key}>`
}

export async function renderSections(
  agent: Agent,
  input: Omit<PromptInput, "agent" | "shown">,
  context: Context
) {
  const rendered: Array<[string, string]> = []
  const full = { ...input, agent, shown: {} } as PromptInput
  for (const section of agent.sections) {
    let text: string | undefined
    try {
      text = await section.render(full, context)
    } catch (error) {
      console.warn(`[smith] prompt section ${section.key} failed:`, error)
      continue
    }
    if (text === undefined) continue
    rendered.push([section.key, tagged(section.key, text, section.tag)])
  }
  return rendered
}

export function replayedSections(messages: readonly Message[]) {
  const current = getCurrentSystemMessage(messages)
  if (!current) return undefined
  const updates = messages.filter(
    (message) => message.role === "system" && message.sections !== undefined
  ).length
  const sections: Array<[string, string]> = []
  const content = getSystemMessageText({ ...current, sections: undefined })
  if (content.length > 0) sections.push(["system", content])
  for (const [key, value] of Object.entries(current.sections ?? {}))
    if (value !== null) sections.push([key, value])
  return {
    sections,
    text: getSystemMessageText(current),
    updates: Math.max(0, updates - 1),
  }
}

export function scopeText(
  section: SystemPromptSection,
  scope: SystemPromptFile["scope"]
) {
  const paths = new Set(
    (section.files ?? [])
      .filter((file) => file.scope === scope)
      .map((file) => file.path)
  )
  return [
    ...section.text.matchAll(
      /<project_instructions path="([^"]*)">[\s\S]*?<\/project_instructions>/g
    ),
  ]
    .filter((match) => paths.has(match[1] ?? ""))
    .map((match) => match[0])
    .join("\n\n")
}

export function describeSections(
  sections: ReadonlyArray<readonly [string, string]>,
  options: {
    agent: Agent | undefined
    resources: PiResources | undefined
    agentDir: string
  }
): SystemPromptSection[] {
  const { agent, resources, agentDir } = options
  const root = agentDir.replace(/\/+$/, "")
  return sections.map(([id, text]) => {
    const wrapped = text.startsWith(`<${id}>\n`) && text.endsWith(`\n</${id}>`)
    const section: SystemPromptSection = {
      id,
      title: titleOf(id),
      text,
      tagged: wrapped,
    }
    const extension = agent ? sectionExtension(agent, id) : undefined
    if (extension) section.extension = extension
    if (id === "preamble" && resources?.systemPromptPath)
      section.source = resources.systemPromptPath
    if (id === "addendum" && resources?.appendSystemPromptPaths.length === 1)
      section.source = resources.appendSystemPromptPaths[0]
    if (id === "project_context" && resources) {
      section.files = resources.agentsFiles
        .filter(({ path }) => text.includes(`path="${path}"`))
        .map(({ path }) => ({
          path,
          scope: path.startsWith(`${root}/`) ? "global" : "project",
        }))
    }
    return section
  })
}

export async function systemPromptOf(options: {
  cwd: string
  messages: readonly Message[]
  agent: Agent
  env: () => PromptInput["env"]
  read: DocumentReader
  conversationId: PromptInput["conversationId"]
  resources: PiResources | undefined
  agentDir: string
  context: Context
}): Promise<SystemPrompt> {
  const { agent, resources, agentDir, cwd } = options
  const replayed = replayedSections(options.messages)
  if (replayed) {
    return {
      cwd,
      sent: true,
      updates: replayed.updates,
      sections: describeSections(replayed.sections, {
        agent,
        resources,
        agentDir,
      }),
      text: replayed.text,
      tools: getCurrentTools(options.messages),
      deferred: agent.deferred.map((tool) => tool.name),
    }
  }
  const rendered = await renderSections(
    agent,
    {
      conversationId: options.conversationId,
      env: options.env(),
      read: options.read,
    },
    options.context
  )
  return {
    cwd,
    sent: false,
    updates: 0,
    sections: describeSections(rendered, { agent, resources, agentDir }),
    text: getSystemMessageText({
      role: "system",
      content: "",
      sections: Object.fromEntries(rendered),
      timestamp: 0,
    }),
    tools: agent.tools.map(toToolDeclaration),
    deferred: agent.deferred.map((tool) => tool.name),
  }
}
