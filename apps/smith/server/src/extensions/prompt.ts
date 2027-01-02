import { formatSkillsForPrompt } from "@earendil-works/pi-coding-agent"
import {
  defineExtension,
  section,
  type PromptInput,
} from "@earendil-works/pi-durable"

import type { PrivateFolders } from "../core/no-project.ts"
import type { ResourceCache } from "../core/resources.ts"
import { AgentMetaDoc } from "../core/agents.ts"
import { deferredParts } from "../core/deferred.ts"

const DEFAULT_PREAMBLE =
  "You are an expert coding assistant operating inside Smith, a coding agent harness built on pi. You help users by reading files, executing commands, editing code, and writing new files."

const NO_PROJECT_NOTE =
  "You have no project; this folder is your own place for files."

const MAIN_AGENT_NOTE = [
  "You are the main agent of this project. The user brings everything about it to you: ideas, bugs, questions.",
  "- Do small things yourself. Give larger or parallel work to subagents, each with a complete brief, and in its own worktree when it edits files.",
  "- Check the work of a subagent before you report or merge it.",
  "- Tell the user the result, not the process. Ask only when the decision is the user's.",
].join("\n")

const TOOL_GUIDELINES: Record<string, string[]> = {
  read: ["Use read to examine files instead of cat or sed."],
  edit: [
    "Make all changes to one file in one edit call, with one entry in edits[] for each change.",
  ],
  write: ["Use write only for new files or complete rewrites."],
  web_search: [
    "Use web_search when current, external, or linked information could help",
  ],
  watch: [
    "To wait for something (CI, a deploy, a published version, a file, a command that must succeed), use watch, not sleep or a polling loop in bash.",
  ],
  open_file: [
    "To show the user a specific file or lines (the change you made, a log line), use open_file. Do not open every file you read.",
  ],
  ask_user: [
    "When you need an answer, a choice, or a confirmation from the user, ask with ask_user. This includes an offer at the end of a report, such as 'Should I fix X?'. Write the report, then call ask_user. Do not end your turn with a question in plain text.",
  ],
}

function toolNames(input: PromptInput) {
  return [...input.agent.tools, ...input.agent.deferred].map(
    (tool) => tool.name
  )
}

function cwdOf(input: PromptInput) {
  return input.agent.cwd ?? input.env?.cwd ?? process.cwd()
}

function rules(names: readonly string[]) {
  const result: string[] = []
  const add = (rule: string) => {
    const normalized = rule.trim()
    if (normalized && !result.includes(normalized)) result.push(normalized)
  }
  if (names.includes("bash"))
    add("Use bash for file operations like ls, rg, find")
  for (const name of names)
    for (const rule of TOOL_GUIDELINES[name] ?? []) add(rule)
  add(
    "To draw a diagram (a flow, a sequence, a state machine, a dependency graph), write a ```mermaid code block; the user sees it drawn."
  )
  add("Be concise in your responses")
  add("Show file paths clearly when working with files")
  return result.map((rule) => `- ${rule}`).join("\n")
}

export function createPromptExtension(
  resources: ResourceCache,
  privateFolders?: PrivateFolders
) {
  return defineExtension({
    name: "smith",
    tools: deferredParts.tools,
    hooks: deferredParts.hooks,
    sections: [
      section(
        "preamble",
        async (input) =>
          (await resources.get(cwdOf(input))).customSystemPrompt ??
          DEFAULT_PREAMBLE,
        { tag: false }
      ),
      section("rules", (input) => rules(toolNames(input))),
      section("main_agent", async (input, context) => {
        const meta = await input.read.snapshot(
          AgentMetaDoc,
          input.conversationId,
          context
        )
        return meta?.main ? MAIN_AGENT_NOTE : undefined
      }),
      ...deferredParts.sections,
      section("addendum", async (input) => {
        const append = (await resources.get(cwdOf(input))).appendSystemPrompt
        return append.length > 0 ? append.join("\n\n") : undefined
      }),
      section("project_context", async (input) => {
        const files = (await resources.get(cwdOf(input))).agentsFiles
        if (files.length === 0) return undefined
        return [
          "Project-specific instructions and guidelines:",
          ...files.map(
            ({ path, content }) =>
              `<project_instructions path="${path}">\n${content}\n</project_instructions>`
          ),
        ].join("\n\n")
      }),
      section("skills", async (input) => {
        const names = toolNames(input)
        const reader = names.includes("read")
          ? "read"
          : names.includes("bash")
            ? "bash"
            : undefined
        if (!reader) return undefined
        const skills = (await resources.get(cwdOf(input))).skills
        if (skills.length === 0) return undefined
        return formatSkillsForPrompt(skills, reader).trim() || undefined
      }),
      section("cwd", (input) => {
        const cwd = cwdOf(input)
        const path = cwd.replace(/\\/g, "/")
        return privateFolders?.owns(cwd) ? `${path}\n${NO_PROJECT_NOTE}` : path
      }),
    ],
  })
}
