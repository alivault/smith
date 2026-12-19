/**
 * A fake OpenAI-compatible model for end-to-end tests and local trials. It
 * never calls a real model.
 *
 * - A user message `SPAWN: <goal>` makes it call `spawn_subagent` with the
 *   goal and the `ask_user` tool. A report of another agent (`[Subagent …`, `[Agent …`) gets an echo.
 * - A user message with `ASK` makes it call `ask_user` with a question.
 * - After the answer of `ask_user`, it answers with the answer, and with
 *   the URL of a pull request when the message had `PR`.
 * - A user message `SHOT: <url>` makes it open the URL in the browser tool
 *   and take a screenshot (`SHOT FULL: <url>`: a full-page one).
 * - Any other message gets `echo: <the last user text>` (cut).
 *
 * Run it alone: `node test/fixtures/fake-model.ts <port>`.
 */
import { mkdir, writeFile } from "node:fs/promises"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

type ChatMessage = { role: string; content: unknown; tool_call_id?: string }

function textOf(content: unknown) {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return (content as Array<{ type?: string; text?: string }>)
    .map((part) => part.text ?? "")
    .join("")
}

export const FAKE_PR_URL = "https://github.com/acme/shop/pull/42"

export async function startFakeModel(
  options: { port?: number; delayMs?: number } = {}
): Promise<{
  server: Server
  port: number
  requests: number
  close(): Promise<void>
}> {
  const state = { requests: 0 }
  const server = createServer((request, response) => {
    let raw = ""
    request.on("data", (chunk) => (raw += chunk))
    request.on("end", () => {
      state.requests += 1
      const body = JSON.parse(raw || "{}") as { messages?: ChatMessage[] }
      const messages = body.messages ?? []
      const last = messages.at(-1)
      const lastUser = [...messages].reverse().find((m) => m.role === "user")
      const userText = textOf(lastUser?.content)
      const chunk = (delta: Record<string, unknown>, finish: string | null) =>
        `data: ${JSON.stringify({
          id: "c1",
          object: "chat.completion.chunk",
          created: 1,
          model: "fake",
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`
      response.writeHead(200, { "content-type": "text/event-stream" })
      const toolCall = (name: string, args: unknown) => {
        response.write(
          chunk(
            {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: `call_${state.requests}`,
                  type: "function",
                  function: { name, arguments: JSON.stringify(args) },
                },
              ],
            },
            null
          )
        )
        response.write(chunk({}, "tool_calls"))
      }
      // The images of a tool result come in a user message after it, so
      // find the SHOT prompt and the tool results after it.
      const shotAt = messages.findLastIndex(
        (m) => m.role === "user" && /^SHOT( FULL)?:/.test(textOf(m.content))
      )
      const shot =
        shotAt >= 0 &&
        !messages
          .slice(shotAt + 1)
          .some(
            (m) =>
              m.role === "user" &&
              !textOf(m.content).startsWith("Attached image")
          )
          ? /^SHOT( FULL)?:\s*(\S+)/.exec(textOf(messages[shotAt]!.content))
          : null
      const shotResults = shot
        ? messages
            .slice(shotAt + 1)
            .filter((m) => m.role === "tool")
            .map((m) => textOf(m.content))
        : []
      const finish = () => {
        if (shot && !shotResults.some((t) => t.startsWith("Screenshot of"))) {
          if (shotResults.some((t) => t.startsWith("Tab ")))
            toolCall("browser", {
              action: "screenshot",
              ...(shot[1] ? { full_page: true } : {}),
            })
          else toolCall("browser", { action: "open", url: shot[2] })
        } else if (shot) {
          response.write(
            chunk({ role: "assistant", content: "Here is the page." }, null)
          )
          response.write(chunk({}, "stop"))
        } else if (last?.role === "tool") {
          const answer = textOf(last.content)
          const pr = messages.some(
            (m) => m.role === "user" && textOf(m.content).includes("PR")
          )
          response.write(
            chunk(
              {
                role: "assistant",
                content: `Done. You answered: ${answer.slice(0, 200)}${pr ? `\n\nI opened ${FAKE_PR_URL}` : ""}`,
              },
              null
            )
          )
          response.write(chunk({}, "stop"))
        } else if (userText.startsWith("SPAWN:")) {
          response.write(
            chunk(
              {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: `call_${state.requests}`,
                    type: "function",
                    function: {
                      name: "spawn_subagent",
                      arguments: JSON.stringify({
                        goal: userText.slice("SPAWN:".length).trim(),
                        name: "Retry helper",
                        add: ["ask_user"],
                      }),
                    },
                  },
                ],
              },
              null
            )
          )
          response.write(chunk({}, "tool_calls"))
        } else if (
          userText.includes("ASK") &&
          !/^\[(?:Subagent|Agent) /.test(userText)
        ) {
          response.write(
            chunk(
              {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: `call_${state.requests}`,
                    type: "function",
                    function: {
                      name: "ask_user",
                      arguments: JSON.stringify({
                        question: "Which retry count should I use?",
                        options: [{ label: "3" }, { label: "5" }],
                        allow_other: true,
                      }),
                    },
                  },
                ],
              },
              null
            )
          )
          response.write(chunk({}, "tool_calls"))
        } else {
          response.write(
            chunk(
              { role: "assistant", content: `echo: ${userText.slice(0, 300)}` },
              null
            )
          )
          response.write(chunk({}, "stop"))
        }
        response.end("data: [DONE]\n\n")
      }
      setTimeout(finish, options.delayMs ?? 10)
    })
  })
  await new Promise<void>((done) =>
    server.listen(options.port ?? 0, "127.0.0.1", done)
  )
  const port = (server.address() as AddressInfo).port
  return {
    server,
    port,
    get requests() {
      return state.requests
    },
    async close() {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
    },
  }
}

/** Write a Pi agent folder whose only model is the fake one. */
export async function writeFakeModelConfig(agentDir: string, port: number) {
  await mkdir(agentDir, { recursive: true })
  await writeFile(
    join(agentDir, "models.json"),
    JSON.stringify({
      providers: {
        fake: {
          baseUrl: `http://127.0.0.1:${port}/v1`,
          api: "openai-completions",
          apiKey: "test",
          models: [
            {
              id: "fake",
              name: "Fake",
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            },
          ],
        },
      },
    })
  )
  await writeFile(
    join(agentDir, "settings.json"),
    JSON.stringify({ defaultProvider: "fake", defaultModel: "fake" })
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fake = await startFakeModel({
    port: Number(process.argv[2] ?? 0),
    delayMs: 1500,
  })
  console.log(`fake model on http://127.0.0.1:${fake.port}/v1`)
}
