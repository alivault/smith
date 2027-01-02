import { execFile } from "node:child_process"

import { plainLine } from "../../toolkit.ts"

export const QUIET_MS = 1500
export const PROMPT_QUIET_MS = 5000
export const INPUT_CHECK_MS = 3000
const TAIL_CHARS = 4096

export type TerminalMode = { echo: boolean; icanon: boolean }

export function readTerminalMode(
  device: string | undefined
): Promise<TerminalMode | undefined> {
  if (!device || process.platform === "win32") return Promise.resolve(undefined)
  const flag = process.platform === "linux" ? "-F" : "-f"
  return new Promise((resolve) => {
    execFile(
      "stty",
      ["-a", flag, device],
      { timeout: 2000 },
      (error, stdout) => {
        if (error) {
          resolve(undefined)
          return
        }
        resolve(parseTerminalMode(stdout))
      }
    )
  })
}

export function parseTerminalMode(stty: string): TerminalMode | undefined {
  const words = new Set(stty.split(/[\s;]+/))
  const echo = words.has("echo") ? true : words.has("-echo") ? false : undefined
  const icanon = words.has("icanon")
    ? true
    : words.has("-icanon")
      ? false
      : undefined
  if (echo === undefined || icanon === undefined) return undefined
  return { echo, icanon }
}

export function promptLike(line: string) {
  const text = line.trim()
  if (!text || text.length > 200) return false
  return (
    /[:?]$/.test(text) ||
    /\[[yn]\/[yn]\]\s*[:?]?$/i.test(text) ||
    /\((?:yes\/no|y\/n)[^)]*\)\s*[:?]?$/i.test(text) ||
    /[$#❯]$/.test(text) ||
    /(^|\s)>$/.test(text)
  )
}

export function lastLine(output: string) {
  const lines = output.split("\n")
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = plainLine(lines[index]!)
    if (line.trim()) return line
  }
  return ""
}

export type InputWaitEvents = {
  waiting(prompt: string, secret: boolean): void
  resumed(): void
  ignored(prompt: string, secret: boolean): void
}

export class InputWaitWatcher {
  readonly #device: string | undefined
  readonly #events: InputWaitEvents
  readonly #readMode: typeof readTerminalMode
  readonly #quietMs: number
  readonly #promptQuietMs: number
  readonly #inputCheckMs: number
  #tail = ""
  #lastOutputAt = Date.now()
  #waiting: { prompt: string; secret: boolean } | undefined
  #timer: NodeJS.Timeout | undefined
  #inputTimer: NodeJS.Timeout | undefined
  #checking = false
  #stopped = false
  readonly #promptLines: boolean

  constructor(
    device: string | undefined,
    events: InputWaitEvents,
    options: {
      readMode?: typeof readTerminalMode
      quietMs?: number
      promptQuietMs?: number
      inputCheckMs?: number
      promptLines?: boolean
    } = {}
  ) {
    this.#promptLines = options.promptLines ?? true
    this.#device = device
    this.#events = events
    this.#readMode = options.readMode ?? readTerminalMode
    this.#quietMs = options.quietMs ?? QUIET_MS
    this.#promptQuietMs = options.promptQuietMs ?? PROMPT_QUIET_MS
    this.#inputCheckMs = options.inputCheckMs ?? INPUT_CHECK_MS
    this.#schedule(this.#quietMs)
  }

  get waiting() {
    return this.#waiting
  }

  output(data: string) {
    if (this.#stopped || !data) return
    this.#lastOutputAt = Date.now()
    this.#tail = (this.#tail + data).slice(-TAIL_CHARS)
    if (this.#inputTimer) {
      clearTimeout(this.#inputTimer)
      this.#inputTimer = undefined
    }
    if (this.#waiting && /[\r\n]/.test(data)) {
      this.#waiting = undefined
      this.#events.resumed()
    }
    this.#schedule(this.#quietMs)
  }

  input(data: string) {
    if (this.#stopped || !this.#waiting || !/[\r\n]/.test(data)) return
    const sentAt = Date.now()
    if (this.#inputTimer) clearTimeout(this.#inputTimer)
    this.#inputTimer = setTimeout(() => {
      this.#inputTimer = undefined
      void this.#checkInput(sentAt)
    }, this.#inputCheckMs)
    this.#inputTimer.unref()
  }

  stop() {
    this.#stopped = true
    if (this.#timer) clearTimeout(this.#timer)
    if (this.#inputTimer) clearTimeout(this.#inputTimer)
  }

  #schedule(ms: number) {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      void this.#check()
    }, ms)
    this.#timer.unref()
  }

  async #state() {
    const mode = await this.#readMode(this.#device)
    const prompt = lastLine(this.#tail)
    const secret = Boolean(mode && !mode.echo && mode.icanon)
    const quiet = Date.now() - this.#lastOutputAt
    if (secret) return { prompt, secret, waiting: true, retryIn: 0 }
    if (this.#promptLines && promptLike(prompt)) {
      if (quiet >= this.#promptQuietMs)
        return { prompt, secret, waiting: true, retryIn: 0 }
      return {
        prompt,
        secret,
        waiting: false,
        retryIn: this.#promptQuietMs - quiet,
      }
    }
    return { prompt, secret, waiting: false, retryIn: 0 }
  }

  async #check() {
    if (this.#stopped || this.#waiting || this.#checking) return
    this.#checking = true
    const outputAt = this.#lastOutputAt
    try {
      const state = await this.#state()
      if (this.#stopped || outputAt !== this.#lastOutputAt) return
      if (state.waiting) {
        this.#waiting = { prompt: state.prompt, secret: state.secret }
        this.#events.waiting(state.prompt, state.secret)
      } else if (state.retryIn > 0) this.#schedule(state.retryIn)
    } finally {
      this.#checking = false
    }
  }

  async #checkInput(sentAt: number) {
    if (this.#stopped || this.#lastOutputAt > sentAt) return
    const state = await this.#state()
    if (this.#stopped || this.#lastOutputAt > sentAt) return
    if (state.secret || (this.#promptLines && promptLike(state.prompt)))
      this.#events.ignored(state.prompt, state.secret)
  }
}
