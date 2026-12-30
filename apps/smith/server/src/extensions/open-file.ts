import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"

import Type from "typebox"
import { defineExtension, defineTool } from "@earendil-works/pi-durable"

import { projectFileTarget } from "../services/files.ts"
import { agentIdOf, type HostBridge } from "./host.ts"
import { cwdOf, errorResult, textResult } from "./util.ts"

export type OpenFileEvent = {
  type: "open_file"
  agentId: string
  cwd: string
  path: string
  line?: number
  endLine?: number
  note?: string
  callId: string
}

export type OpenFileTarget = {
  path: string
  line?: number
  endLine?: number
  note?: string
}

const COUNT_LIMIT = 5_000_000
const NOTE_LIMIT = 200

function expandHome(path: string) {
  if (path === "~") return homedir()
  if (path.startsWith("~/")) return join(homedir(), path.slice(2))
  return path
}

function lineNumber(value: unknown, name: string) {
  if (value === undefined || value === null) return undefined
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1)
    throw new Error(`${name} must be a whole number from 1`)
  return number
}

export async function resolveOpenFile(
  cwd: string,
  args: { path?: unknown; line?: unknown; end_line?: unknown; note?: unknown }
): Promise<OpenFileTarget> {
  const requested = typeof args.path === "string" ? args.path.trim() : ""
  if (!requested) throw new Error("path is required")
  const line = lineNumber(args.line, "line")
  let endLine = lineNumber(args.end_line, "end_line")
  if (endLine !== undefined && line === undefined)
    throw new Error("end_line needs line")
  if (line !== undefined && endLine !== undefined && endLine < line)
    throw new Error("end_line must not be before line")
  if (endLine === line) endLine = undefined

  const absolute = resolve(cwd, expandHome(requested))
  const path =
    (await projectFileTarget(cwd, requested)) ??
    (await projectFileTarget(cwd, absolute))
  if (!path) {
    const info = await stat(absolute).catch(() => undefined)
    if (!info) throw new Error(`File not found: ${requested}`)
    if (info.isDirectory())
      throw new Error(`Not a file: ${requested} is a folder`)
    if (!info.isFile())
      throw new Error(`Not a file: ${requested} is a device, socket, or pipe`)
    throw new Error(`Cannot open ${requested}`)
  }

  if (line !== undefined) {
    const absolute = isAbsolute(path) ? path : join(cwd, path)
    const info = await stat(absolute)
    if (info.size <= COUNT_LIMIT) {
      const text = await readFile(absolute, "utf8")
      const lines = text.endsWith("\n")
        ? text.split("\n").length - 1
        : text.split("\n").length
      const last = endLine ?? line
      if (last > Math.max(1, lines))
        throw new Error(
          `${path} has ${lines} line${lines === 1 ? "" : "s"}; line ${last} is after its end`
        )
    }
  }

  const note =
    typeof args.note === "string"
      ? args.note.replace(/\s+/g, " ").trim().slice(0, NOTE_LIMIT)
      : ""
  return {
    path,
    ...(line !== undefined ? { line } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
    ...(note ? { note } : {}),
  }
}

export function formatFileTarget(target: OpenFileTarget) {
  if (target.line === undefined) return target.path
  return target.endLine !== undefined
    ? `${target.path}:${target.line}-${target.endLine}`
    : `${target.path}:${target.line}`
}

export function createOpenFileExtension(host: HostBridge) {
  const openFileTool = defineTool({
    name: "open_file",
    description: [
      "Show the user a file in Smith's file viewer, at a line or a highlighted range: the change you made, a log line, the code you talk about.",
      "It returns no content. The file can be any file on this machine; a relative path is from your working directory.",
    ].join(" "),
    parameters: Type.Object({
      path: Type.String({
        description:
          "Relative to the working directory, absolute, or from ~ (any file on this machine)",
      }),
      line: Type.Optional(
        Type.Integer({
          minimum: 1,
          description: "First line (1-based)",
        })
      ),
      end_line: Type.Optional(
        Type.Integer({
          minimum: 1,
          description: "Last line to highlight",
        })
      ),
      note: Type.Optional(
        Type.String({
          description: "One short line shown with the file",
        })
      ),
    }),
    replay: "safe",
    async execute(args, api, context) {
      const cwd = await cwdOf(api, context)
      let target: OpenFileTarget
      try {
        target = await resolveOpenFile(cwd, args as Record<string, unknown>)
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error)
        )
      }
      const services = await host.ready(context.abortSignal)
      const own = agentIdOf(api.conversationId)
      const agentId = services.agents.current(own) ?? own
      const event: OpenFileEvent = {
        type: "open_file",
        agentId,
        cwd,
        callId: api.callId,
        ...target,
      }
      services.events.push(event, { agentId })
      return textResult(
        `Sent ${formatFileTarget(target)} to the user's file viewer. It opens when the user looks at this agent; the user can also open it from this tool call.`,
        { details: { cwd, ...target } }
      )
    },
  })

  return defineExtension({ name: "open-file", tools: [openFileTool] })
}
