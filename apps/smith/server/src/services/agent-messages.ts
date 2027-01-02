import { LOCAL_MACHINE_ID } from "../machines/profiles.ts"

const TEXT_CHARS = 90

export type AgentMessage = {
  machineId: string
  from: string
  to: string
  text: string
}

type Note = { from: string; to: string; text: string }

function firstWords(text: string) {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#+|[-*>]|\d+\.)\s+/gm, "")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
  return plain.length > TEXT_CHARS
    ? `${plain.slice(0, TEXT_CHARS - 1).trimEnd()}…`
    : plain
}

export function parseAgentMessage(
  machineId: string,
  payload: { type: string; [key: string]: unknown }
): AgentMessage | undefined {
  const { type, from, to, text } = payload
  if (
    type !== "agent_message" ||
    typeof from !== "string" ||
    typeof to !== "string" ||
    typeof text !== "string"
  )
    return undefined
  return { machineId, from, to, text }
}

export class AgentMessages {
  readonly #listeners = new Set<(message: AgentMessage) => void>()

  note({ from, to, text }: Note) {
    this.pass({
      machineId: LOCAL_MACHINE_ID,
      from,
      to,
      text: firstWords(text),
    })
  }

  pass(message: AgentMessage) {
    for (const listener of this.#listeners) listener(message)
  }

  subscribe(listener: (message: AgentMessage) => void) {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }
}
