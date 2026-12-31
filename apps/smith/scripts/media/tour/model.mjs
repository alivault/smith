import { createServer } from "node:http"

import { AGENTS } from "./script.mjs"

const WORD_MS = 34
const TITLE_PROMPT = "You write short agent names"

const textOf = (content) =>
  typeof content === "string"
    ? content
    : (content ?? []).map((part) => part.text ?? "").join("\n")

export function startModel(slow) {
  const places = new Map()
  const gates = new Map()
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms * slow))

  const gate = (name) => {
    if (!gates.has(name)) gates.set(name, Promise.withResolvers())
    return gates.get(name)
  }

  async function answer(body, response) {
    const texts = body.messages
      .filter((message) => message.role === "user")
      .map((message) => textOf(message.content))
    const agent = AGENTS.find(({ match }) =>
      texts.some((t) => t.includes(match))
    )
    const send = (delta, finish = null, extra = {}) =>
      response.write(
        `data: ${JSON.stringify({
          id: "tour",
          object: "chat.completion.chunk",
          created: 1,
          model: body.model,
          choices: [{ index: 0, delta, finish_reason: finish }],
          ...extra,
        })}\n\n`
      )
    const end = (reason, tokens) => {
      send({}, reason, {
        usage: {
          prompt_tokens: tokens,
          completion_tokens: 420,
          total_tokens: tokens + 420,
          prompt_tokens_details: { cached_tokens: Math.round(tokens * 0.9) },
        },
      })
      response.end("data: [DONE]\n\n")
    }
    response.writeHead(200, { "content-type": "text/event-stream" })
    response.flushHeaders()

    if (!body.tools?.length) {
      const system = textOf(body.messages[0]?.content)
      send({
        role: "assistant",
        content: system.includes(TITLE_PROMPT) && agent ? agent.title : "Note",
      })
      return end("stop", 900)
    }
    if (!agent)
      throw new Error(`No script for: ${texts.join("\n").slice(0, 200)}`)

    const place = places.get(agent.key) ?? 0
    const step = agent.steps[place]
    if (!step)
      throw new Error(`The script of ${agent.key} has no step ${place}`)
    const tokens = agent.tokens + place * 7_100
    places.set(agent.key, place + 1)
    if (step.gate) await gate(step.gate).promise
    await sleep(step.wait ?? 500)
    send({ role: "assistant", content: "" })
    for (const word of (step.say ?? "").match(/\S+\s*/g) ?? []) {
      send({ content: word })
      await sleep(WORD_MS)
    }
    if (!step.tools) return end("stop", tokens)
    if (step.say) await sleep(250)
    step.tools.forEach(({ name, args }, index) =>
      send({
        tool_calls: [
          {
            index,
            id: `call_${agent.key.replaceAll("-", "")}${place}${index}`,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      })
    )
    end("tool_calls", tokens)
  }

  const server = createServer(async (request, response) => {
    let body = ""
    for await (const chunk of request) body += chunk
    try {
      await answer(JSON.parse(body || "{}"), response)
    } catch (error) {
      console.error(error)
      response.destroy()
    }
  })
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () =>
      done({
        url: `http://127.0.0.1:${server.address().port}/v1`,
        open: (name) => gate(name).resolve(),
        stop: () => server.close(),
      })
    )
  )
}
