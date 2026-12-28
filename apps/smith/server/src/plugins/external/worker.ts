/**
 * One external plugin in its own Node process.
 *
 * The process runs with Node's permission model: it can read its plugin
 * directory and its own data directory, write only its data directory, and
 * has no network, child processes, workers, or FFI. It gets no environment
 * variables from Smith. The only channel to the host is the versioned JSON
 * IPC protocol in the bootstrap below.
 */
import { spawn, type ChildProcess } from "node:child_process"
import { mkdir, realpath } from "node:fs/promises"
import { join, sep } from "node:path"

import type { JsonValue } from "@earendil-works/chord/json"

export type ExternalToolInfo = {
  name: string
  description: string
  parameters: Record<string, unknown>
  replay?: "safe" | "unsafe"
}

export type ExternalCommandInfo = {
  name: string
  readOnly: boolean
}

export type ExternalReady = {
  tools: ExternalToolInfo[]
  commands: ExternalCommandInfo[]
}

export type ExternalToolContext = {
  cwd: string
  conversationId: string
  config: Readonly<Record<string, JsonValue>>
  dataDir: string
}

export type ExternalToolResult = {
  text: string
  isError?: boolean
  details?: JsonValue
}

export type ExternalCommandContext = {
  config: Readonly<Record<string, JsonValue>>
  dataDir: string
}

export type ExternalCommandInput = {
  agentId: string
  conversationId: string
  body: Record<string, unknown>
}

const START_TIMEOUT_MS = 10_000
export const EXTERNAL_TOOL_TIMEOUT_MS = 120_000
export const EXTERNAL_COMMAND_TIMEOUT_MS = 60_000
const TAIL_LIMIT = 8_192

const BOOTSTRAP = [
  'import { pathToFileURL } from "node:url"',
  'import { syncBuiltinESMExports } from "node:module"',
  'import os from "node:os"',
  'import v8 from "node:v8"',
  "let tools = []",
  "let commands = []",
  'const send = (message) => { if (typeof process.send === "function") process.send(message) }',
  // The permission model does not cover these. `_debugProcess` opens the
  // debugger of any process of the user, which can then run code there.
  "for (const [target, name] of [",
  "  [process, 'kill'], [process, '_kill'],",
  "  [process, '_debugProcess'], [process, '_debugEnd'],",
  "  [os, 'setPriority'], [v8, 'setFlagsFromString'],",
  "]) {",
  "  Object.defineProperty(target, name, {",
  "    value() {",
  "      const error = new Error('A Smith plugin may not use ' + name)",
  "      error.code = 'ERR_ACCESS_DENIED'",
  "      throw error",
  "    },",
  "    enumerable: false,",
  "    configurable: false,",
  "    writable: false,",
  "  })",
  "}",
  "syncBuiltinESMExports()",
  'process.on("message", async (message) => {',
  "  if (!message || typeof message !== 'object') return",
  "  const id = message.id",
  "  try {",
  '    if (message.type === "init") {',
  "      const module = await import(pathToFileURL(message.entry).href)",
  "      const definition = module.default ?? module.plugin",
  "      if (!definition || typeof definition !== 'object' || Array.isArray(definition))",
  "        throw new Error('The plugin must export an object as its default export.')",
  "      tools = Array.isArray(definition.tools) ? definition.tools : []",
  "      commands = Array.isArray(definition.commands) ? definition.commands : []",
  "      const metadata = {",
  "        tools: tools.map((tool) => ({",
  "          name: tool?.name,",
  "          description: tool?.description,",
  "          parameters: tool?.parameters,",
  "          ...(tool?.replay ? { replay: tool.replay } : {}),",
  "        })),",
  "        commands: commands.map((command) => ({",
  "          name: command?.name,",
  "          readOnly: command?.readOnly === true,",
  "        })),",
  "      }",
  '      send({ type: "result", id, result: metadata })',
  '    } else if (message.type === "tool") {',
  "      const tool = tools.find((entry) => entry && entry.name === message.name)",
  "      if (!tool || typeof tool.execute !== 'function')",
  "        throw new Error('Unknown tool ' + message.name)",
  "      const result = await tool.execute(message.args ?? {}, message.context)",
  '      send({ type: "result", id, result: result === undefined ? null : result })',
  '    } else if (message.type === "command") {',
  "      const command = commands.find((entry) => entry && entry.name === message.name)",
  "      if (!command || typeof command.run !== 'function')",
  "        throw new Error('Unknown command ' + message.name)",
  "      const result = await command.run(message.input, message.context)",
  '      send({ type: "result", id, result: result === undefined ? null : result })',
  '    } else if (message.type === "shutdown") {',
  "      process.exit(0)",
  "    }",
  "  } catch (error) {",
  '    send({ type: "error", id, message: error instanceof Error ? error.message : String(error) })',
  "  }",
  "})",
].join("\n")

type Pending = {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: NodeJS.Timeout
}

export type ExternalWorkerOptions = {
  id: string
  /** The plugin directory, read-only to the worker. */
  directory: string
  /** The entry module, relative to the plugin directory. */
  entry: string
  /** This plugin's data directory, the only place it may write. */
  dataDir: string
}

export class ExternalWorker {
  readonly #id: string
  readonly #child: ChildProcess
  readonly #dataDir: string
  readonly #pending = new Map<string, Pending>()
  #tail = ""
  #exited = false
  #failure: Error | undefined

  private constructor(id: string, child: ChildProcess, dataDir: string) {
    this.#id = id
    this.#child = child
    this.#dataDir = dataDir
    child.on("message", (message) => this.#receive(message))
    for (const stream of [child.stdout, child.stderr])
      stream?.on("data", (chunk: Buffer) => {
        this.#tail = (this.#tail + chunk.toString("utf8")).slice(-TAIL_LIMIT)
      })
    child.on("exit", (code, signal) => {
      this.#exited = true
      const reason = this.#failure ?? this.#exitError(code, signal)
      this.#failure = reason
      this.#rejectAll(reason)
    })
    child.on("error", (error) => this.#fail(error))
  }

  static async start(options: ExternalWorkerOptions) {
    const directory = await realpath(options.directory)
    const entry = await realpath(join(directory, options.entry))
    if (!entry.startsWith(directory + sep))
      throw new Error(
        `Plugin ${options.id} entry is outside its plugin directory`
      )
    await mkdir(options.dataDir, { recursive: true })
    const dataDir = await realpath(options.dataDir)
    const child = spawn(
      process.execPath,
      [
        "--permission",
        `--allow-fs-read=${directory}`,
        `--allow-fs-read=${dataDir}`,
        `--allow-fs-write=${dataDir}`,
        "--max-old-space-size=256",
        "--input-type=module",
        "--eval",
        BOOTSTRAP,
      ],
      {
        cwd: dataDir,
        env: {},
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        serialization: "json",
        windowsHide: true,
      }
    )
    const worker = new ExternalWorker(options.id, child, dataDir)
    try {
      const ready = (await worker.#request(
        { type: "init", entry },
        START_TIMEOUT_MS
      )) as ExternalReady
      return { worker, ready }
    } catch (error) {
      await worker.close().catch(() => undefined)
      throw error
    }
  }

  /** The plugin's own read/write data directory, as granted to its process. */
  get dataDir() {
    return this.#dataDir
  }

  async tool(
    name: string,
    args: unknown,
    context: ExternalToolContext
  ): Promise<ExternalToolResult> {
    const result = await this.#request(
      { type: "tool", name, args, context },
      EXTERNAL_TOOL_TIMEOUT_MS
    )
    if (!isRecord(result) || typeof result.text !== "string")
      throw new Error(
        `Plugin ${this.#id} tool ${name} did not return { text: string }`
      )
    if (result.isError !== undefined && typeof result.isError !== "boolean")
      throw new Error(
        `Plugin ${this.#id} tool ${name} returned a non-boolean isError`
      )
    return {
      text: result.text,
      ...(result.isError !== undefined ? { isError: result.isError } : {}),
      ...(result.details !== undefined
        ? { details: result.details as JsonValue }
        : {}),
    }
  }

  async command(
    name: string,
    input: ExternalCommandInput,
    context: ExternalCommandContext
  ): Promise<unknown> {
    return this.#request(
      { type: "command", name, input, context },
      EXTERNAL_COMMAND_TIMEOUT_MS
    )
  }

  async close() {
    if (!this.#exited) {
      try {
        this.#child.send({ type: "shutdown" }, () => undefined)
      } catch {
        // The worker already stopped.
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.#child.kill("SIGKILL")
          resolve()
        }, 500)
        this.#child.once("exit", () => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
    this.#rejectAll(new Error(`Plugin ${this.#id} stopped`))
  }

  #request(message: Record<string, unknown>, timeoutMs: number) {
    if (this.#exited || this.#failure)
      return Promise.reject(
        this.#failure ?? new Error(`Plugin ${this.#id} stopped`)
      )
    const id = `r${++nextRequest}`
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id)
        const error = new Error(
          `Plugin ${this.#id} did not answer within ${timeoutMs} ms`
        )
        this.#fail(error)
        reject(error)
      }, timeoutMs)
      this.#pending.set(id, { resolve, reject, timer })
      this.#child.send({ ...message, id }, (error) => {
        if (error) this.#settle(id, undefined, error)
      })
    })
  }

  #receive(message: unknown) {
    if (!isRecord(message) || typeof message.id !== "string") return
    if (message.type === "result")
      this.#settle(message.id, message.result, undefined)
    else if (message.type === "error")
      this.#settle(
        message.id,
        undefined,
        new Error(
          typeof message.message === "string"
            ? message.message
            : `Plugin ${this.#id} failed`
        )
      )
  }

  #settle(id: string, value: unknown, error: Error | undefined) {
    const pending = this.#pending.get(id)
    if (!pending) return
    this.#pending.delete(id)
    clearTimeout(pending.timer)
    if (error) pending.reject(error)
    else pending.resolve(value)
  }

  #fail(error: Error) {
    if (this.#failure) return
    this.#failure = error
    this.#rejectAll(error)
    if (!this.#exited) this.#child.kill("SIGKILL")
  }

  #rejectAll(error: Error) {
    for (const [id, pending] of this.#pending) {
      this.#pending.delete(id)
      clearTimeout(pending.timer)
      pending.reject(error)
    }
  }

  #exitError(code: number | null, signal: NodeJS.Signals | null) {
    const tail = this.#tail.trim()
    return new Error(
      `Plugin ${this.#id} stopped (${signal ?? `exit ${code ?? "unknown"}`})${tail ? `: ${tail}` : ""}`
    )
  }
}

let nextRequest = 0

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}
