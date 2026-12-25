import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"
import { isAbsolute } from "node:path"
import { executeControl } from "./control.mjs"

// Local stdio only. No HTTP listener, reusable bearer key or agent-supplied
// Smith data directory. A client is trusted like the user that launches it.
export function mcpServer(invoke, allowControl = false) {
  const mcp = new McpServer({
    name: "smith-next",
    title: "Smith",
    version: "0.1.0",
  })
  const key = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/)
  const id = { id: key }
  const workspace = { workspace: key.optional() }
  const timeout = z.number().int().min(1).max(3600).optional()
  const wait = { wait: z.boolean().optional(), timeout }
  const message = z
    .string()
    .min(1)
    .max(64000)
    .refine((value) => value.trim().length > 0)
  function tool(name, description, shape, build, writes = false) {
    if (writes && !allowControl) return
    mcp.registerTool(
      name,
      {
        description,
        inputSchema: z.strictObject(shape),
        annotations: { readOnlyHint: !writes, destructiveHint: writes },
      },
      async (args, extra) => {
        try {
          const request = build(args)
          const { answer, code } = await invoke(
            { ...request, timeout: args.timeout ?? 60 },
            extra.signal
          )
          return {
            content: [{ type: "text", text: JSON.stringify(answer) }],
            isError: code === 1,
          }
        } catch {
          return {
            content: [
              {
                type: "text",
                text: "Smith could not confirm this request. Check the server and session before retrying.",
              },
            ],
            isError: true,
          }
        }
      }
    )
  }
  tool(
    "list_machines",
    "List machines and permissions in this workspace.",
    workspace,
    ({ workspace }) => ({ payload: { action: "machines", workspace } })
  )
  tool("list_projects", "List Smith projects.", {}, () => ({
    payload: { action: "projects" },
  }))
  tool(
    "list_agents",
    "List active Smith sessions and run status.",
    workspace,
    ({ workspace }) => ({ payload: { action: "sessions", workspace } })
  )
  tool(
    "search_agents",
    "Find user and assistant message snippets across visible sessions.",
    { query: message },
    ({ query }) => ({ payload: { action: "search", query } })
  )
  tool(
    "read_agent",
    "Read recent chat messages or a specific entry. Includes any open Smith question on the current main conversation. Tool summaries omit arguments and output.",
    {
      ...id,
      conversation: z
        .string()
        .regex(/^[1-9]\d{0,19}$/)
        .optional(),
      last: z.number().int().min(1).max(50).optional(),
      entry: z.number().int().positive().optional(),
      include_tools: z.boolean().optional(),
    },
    ({ id, include_tools, ...options }) => ({
      payload: {
        action: "read",
        session: id,
        ...options,
        ...(include_tools ? { includeTools: true } : {}),
      },
    })
  )
  tool(
    "wait_for_agent",
    "Wait for the current turn or question. Timeout is seconds (default 60).",
    { ...id, timeout },
    ({ id }) => ({ payload: { action: "show", session: id }, wait: true })
  )
  tool(
    "answer_agent",
    "Answer a specific open Smith question reported by read_agent or wait_for_agent. Use an exact option label, JSON array of labels for multi, or allowed free text. Answers go to the conversation. Never provide secrets.",
    {
      ...id,
      question_id: key,
      text: z
        .string()
        .min(1)
        .max(4000)
        .refine((value) => value.trim().length > 0),
      ...wait,
    },
    ({ id, question_id, text, wait }) => ({
      payload: { action: "answer", session: id, questionId: question_id, text },
      wait,
    }),
    true
  )
  tool(
    "stop_agent",
    "Request a stop of the current turn.",
    id,
    ({ id }) => ({ payload: { action: "stop", session: id } }),
    true
  )
  tool(
    "send_message",
    "Queue a follow-up. With steer:true, deliver at the next step of a busy turn instead.",
    { ...id, message, ...wait, steer: z.boolean().optional() },
    ({ id, message, wait, steer }) => ({
      payload: {
        action: "send",
        session: id,
        message,
        ...(steer ? { steer: true } : {}),
      },
      wait,
    }),
    true
  )
  tool(
    "start_agent",
    "Start an agent. For a specific machine pass its ID and absolute cwd. Defaults to the MCP process directory or workspace default.",
    {
      ...workspace,
      ...wait,
      goal: message,
      machine: key.optional(),
      cwd: z.string().refine(isAbsolute).optional(),
      worktree: z.boolean().optional(),
      profile: z
        .string()
        .regex(
          /^(?:full|builder|read-only|reviewer|researcher|researcher-web|preset:[a-z][a-z0-9-]{0,47})$/
        )
        .optional(),
      model: z
        .string()
        .regex(/^[^/\s]+\/\S+$/)
        .optional(),
    },
    ({ goal, cwd, model, workspace, wait, worktree, profile, machine }) => {
      if (machine && (!cwd || worktree || (profile && profile !== "full")))
        throw new Error(
          "Use an absolute machine folder without worktree or restricted profile"
        )
      return {
        payload: {
          action: "new",
          machine,
          message: goal,
          workspace,
          folder: cwd ?? (workspace ? undefined : process.cwd()),
          model,
          profile: profile === "full" ? undefined : profile,
        },
        wait,
        worktree,
      }
    },
    true
  )
  return mcp
}

export async function serveMcp(cli, request) {
  const mcp = mcpServer(
    (args, signal) => executeControl(cli, { ...request, ...args }, signal),
    request.allowControl
  )
  await mcp.connect(new StdioServerTransport())
}
