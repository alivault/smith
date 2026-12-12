/**
 * The coding tools (read, write, edit, bash), with a shell prefix before every
 * bash command: pi's `shellCommandPrefix` setting, as pi's own CLI applies it.
 * A prefix such as `set -u` makes an unset variable an error, so a command like
 * `rm -rf "$DIR"/*` cannot run with `$DIR` empty. `shellPrefix` is read on each
 * call, so a change to the setting applies without a restart.
 *
 * `guard` can refuse a command before it runs (the bash guard of
 * subagents, see `profiles.ts`): it returns the reason. An agent whose
 * profile has `bash: "sandbox"` or `"sandbox-net"` runs each command in the
 * sandbox of `sandbox.ts`, unless its parent added `bash`; without the
 * sandbox, it cannot use bash.
 *
 * A bash call cannot wait for input: it runs with editors and pagers set to
 * programs that end at once, git prompts off, and stdin from `/dev/null` (the
 * execution environment starts the shell with stdin ignored). A call without
 * its own timeout stops after `DEFAULT_TIMEOUT_SECONDS`. `bash-calls.ts`
 * tracks each call, for the agents tool and the watchdog of subagents.
 */
import { execFile } from "node:child_process"
import { promisify } from "node:util"

import Type from "typebox"

import {
  defineExtension,
  defineTool,
  type ConversationId,
  type ToolExecutionApi,
} from "@earendil-works/pi-durable"
import {
  createBashTool,
  createEditTool,
  createReadTool,
  createWriteTool,
  type ReadToolOptions,
} from "@earendil-works/pi-durable/tools"

import type { HostBridge } from "../extensions/host.ts"
import { agentIdOf } from "../extensions/host.ts"
import { childEnvironment } from "../services/child-env.ts"
import { endBashCall, ensureWatchdog, startBashCall } from "./bash-calls.ts"
import { bashGuard, findProfile, toolAccess } from "./profiles.ts"
import { sandboxAvailable, sandboxExecution } from "./sandbox.ts"
import { withDescriptions } from "./schema.ts"

const run = promisify(execFile)

/** The timeout of a bash call that does not give its own. */
export const DEFAULT_TIMEOUT_SECONDS = 15 * 60

/** The environment of every bash call: nothing can wait for input. */
export const NON_INTERACTIVE_ENV: Readonly<Record<string, string>> = {
  GIT_EDITOR: "true",
  GIT_SEQUENCE_EDITOR: "true",
  EDITOR: "true",
  VISUAL: "true",
  GIT_PAGER: "cat",
  PAGER: "cat",
  GIT_TERMINAL_PROMPT: "0",
}

const bashParameters = Type.Object({
  command: Type.String({ description: "The command" }),
  timeout: Type.Optional(
    Type.Number({
      description: `Seconds (default ${DEFAULT_TIMEOUT_SECONDS})`,
    })
  ),
})

/** pi's read tool, with a shorter description. */
function readTool(options: ReadToolOptions) {
  const read = createReadTool(options)
  const formats =
    /images \(([^)]+)\)/.exec(read.description)?.[1] ?? "jpg, png, gif, webp"
  return {
    ...read,
    description: `Read a file. Images (${formats}) come as attachments. Text stops at 2000 lines or 50KB: continue with offset. When you need all of a file, read all of it.`,
    parameters: withDescriptions(read.parameters, {
      path: "Relative or absolute",
      offset: "First line (1-based)",
      limit: "Lines to read",
    }),
  }
}

/** pi's write and edit tools, with shorter descriptions. */
function writeTool() {
  const write = createWriteTool()
  return {
    ...write,
    description:
      "Create a file or replace all of its content. Creates parent directories.",
    parameters: withDescriptions(write.parameters, {
      path: "Relative or absolute",
      content: "The full content",
    }),
  }
}

function editTool() {
  const edit = createEditTool()
  return {
    ...edit,
    description:
      "Replace exact text in one file. Each edits[].oldText must match one unique part of the original file, and edits must not overlap: merge nearby changes into one edit. Do not include large unchanged text to join distant changes.",
    parameters: withDescriptions(edit.parameters, {
      path: "Relative or absolute",
      edits: "Replacements, each matched against the original file",
      "edits.oldText": "Exact text, unique in the file",
      "edits.newText": "Replacement text",
    }),
  }
}

/** The error of a call that the timeout stopped, with what to do instead. */
export function timeoutMessage(seconds: number, isDefault: boolean) {
  return [
    isDefault
      ? `Command timed out after ${seconds} seconds (the default timeout) and was stopped.`
      : `Command timed out after ${seconds} seconds and was stopped.`,
    "Run long work in the background with job_start, or give a larger timeout.",
    "A command that waits for input (an editor, a pager, a prompt) never ends: bash calls get no input.",
  ].join(" ")
}

/** `api` with `output` that also calls `onOutput`. */
function observeOutput(api: ToolExecutionApi, onOutput: () => void) {
  return new Proxy(api, {
    get(target, property) {
      if (property === "output")
        return (...args: Parameters<ToolExecutionApi["output"]>) => {
          onOutput()
          target.output(...args)
        }
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value
    },
  })
}

async function currentBranch(dir: string) {
  try {
    const { stdout } = await run(
      "git",
      ["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"],
      { timeout: 5000 }
    )
    return stdout.trim() || undefined
  } catch {
    return undefined
  }
}

/**
 * Why an agent may not run a command, or undefined. Only subagents
 * (agents with a parent) have a guard.
 */
export async function subagentCommandRefusal(
  host: HostBridge | undefined,
  conversationId: ConversationId,
  command: string,
  cwd: string
) {
  const agents = host?.current?.agents
  const id = agentIdOf(conversationId)
  if (!agents?.has(id)) return undefined
  const meta = agents.meta(id)
  if (!meta.parent) return undefined
  return bashGuard(command, {
    cwd,
    ...(meta.limits?.denyCommands
      ? { denyCommands: meta.limits.denyCommands }
      : {}),
    currentBranch,
  })
}

/** The sandbox that an agent's bash runs in, or undefined for none. */
export function bashSandboxed(
  host: HostBridge | undefined,
  conversationId: ConversationId
) {
  const current = host?.current
  const id = agentIdOf(conversationId)
  if (!current?.agents.has(id)) return undefined
  const meta = current.agents.meta(id)
  const profile = findProfile(meta.profile, current.settings().profiles)
  if (!profile?.bash) return undefined
  const bash = toolAccess(profile, meta.limits).bash
  return bash === "sandbox" || bash === "sandbox-net" ? bash : undefined
}

export function createSmithCodingTools(options: {
  images?: ReadToolOptions["images"]
  shellPrefix: () => string | undefined
  host?: HostBridge
  /** The timeout of a call without its own, in seconds (for tests). */
  defaultTimeout?: number
}) {
  const defaultTimeout = options.defaultTimeout ?? DEFAULT_TIMEOUT_SECONDS
  const markers = new WeakMap<ToolExecutionApi, string>()
  const bash = createBashTool({
    prepare: async (execution, api) => {
      const refusal = await subagentCommandRefusal(
        options.host,
        api.conversationId,
        execution.command,
        execution.cwd
      )
      if (refusal)
        throw new Error(
          `${refusal}. Ask your parent agent: end your turn with a message that starts with "Question:".`
        )
      const prefix = options.shellPrefix()
      if (prefix) execution.command = `${prefix}\n${execution.command}`
      // The user's environment, not the server's (see child-env.ts).
      execution.env = {
        ...(await childEnvironment()),
        ...execution.env,
        ...NON_INTERACTIVE_ENV,
      }
      execution.inheritEnv = false
      const sandbox = bashSandboxed(options.host, api.conversationId)
      if (sandbox) {
        if (!(await sandboxAvailable()))
          throw new Error(
            "This agent's profile runs bash only in a sandbox, and the sandbox needs bubblewrap (bwrap) on Linux or sandbox-exec on macOS, which is not available here. Use read and the other tools, or ask the user for another profile."
          )
        await sandboxExecution(execution, sandbox)
      }
      const marker = markers.get(api)
      if (marker) execution.env.SMITH_TOOL_CALL = marker
    },
  })
  return defineExtension({
    name: "coding-tools",
    tools: [
      readTool(options.images ? { images: options.images } : {}),
      writeTool(),
      editTool(),
      defineTool({
        ...bash,
        description: `Run a bash command in the working directory. Returns stdout and stderr; long output keeps the last 2000 lines or 50KB and saves the rest to a temp file. Stops after ${defaultTimeout / 60} minutes unless you set timeout; run longer work with job_start. No input: stdin is /dev/null, and editors, pagers, and git prompts are off.`,
        parameters: bashParameters,
        async execute(args, api, context) {
          const isDefault = args.timeout === undefined
          const timeout = args.timeout ?? defaultTimeout
          const call = startBashCall({
            agentId: agentIdOf(api.conversationId),
            callId: api.callId,
            command: args.command,
          })
          if (options.host) ensureWatchdog(options.host)
          const observed = observeOutput(api, () => {
            call.lastOutputAt = Date.now()
          })
          markers.set(observed, call.marker)
          try {
            return await bash.execute({ ...args, timeout }, observed, context)
          } catch (error) {
            if (
              error instanceof Error &&
              error.message.startsWith("Command timed out after")
            )
              throw new Error(timeoutMessage(timeout, isDefault))
            throw error
          } finally {
            endBashCall(call)
          }
        },
      }),
    ],
  })
}
