import { createRequire } from "node:module"

import type { Terminal as HeadlessTerminal } from "@xterm/headless"

export const SCROLLBACK = 1000
const FLUSH_TIMEOUT_MS = 2000

type HeadlessModule = typeof import("@xterm/headless")

let headless: HeadlessModule | undefined

function loadHeadless() {
  headless ??= createRequire(import.meta.url)(
    "@xterm/headless"
  ) as HeadlessModule
  return headless
}

export class TerminalScreen {
  readonly #terminal: HeadlessTerminal
  #pending: Promise<void> = Promise.resolve()
  #disposed = false

  constructor(cols: number, rows: number) {
    const { Terminal } = loadHeadless()
    this.#terminal = new Terminal({
      cols,
      rows,
      scrollback: SCROLLBACK,
      allowProposedApi: true,
    })
  }

  readonly #waiting = new Set<() => void>()

  write(data: string) {
    if (this.#disposed || !data) return
    this.#pending = new Promise((resolve) => {
      const done = () => {
        this.#waiting.delete(done)
        resolve()
      }
      this.#waiting.add(done)
      this.#terminal.write(data, done)
    })
  }

  resize(cols: number, rows: number) {
    if (this.#disposed) return
    this.#terminal.resize(cols, rows)
  }

  async flush() {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      this.#pending,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, FLUSH_TIMEOUT_MS)
      }),
    ])
    clearTimeout(timer)
  }

  get size() {
    return { cols: this.#terminal.cols, rows: this.#terminal.rows }
  }

  async visible() {
    await this.flush()
    if (this.#disposed)
      return { rows: [], cursor: { row: 0, col: 0 }, alternate: false }
    const buffer = this.#terminal.buffer.active
    const rows: string[] = []
    for (let row = 0; row < this.#terminal.rows; row += 1)
      rows.push(
        buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? ""
      )
    return {
      rows,
      cursor: { row: buffer.cursorY, col: buffer.cursorX },
      alternate: this.#terminal.buffer.active.type === "alternate",
    }
  }

  async recent(count: number) {
    await this.flush()
    if (this.#disposed) return []
    const buffer = this.#terminal.buffer.active
    const lines: string[] = []
    for (let index = 0; index < buffer.length; index += 1) {
      const line = buffer.getLine(index)
      if (!line) continue
      const text = line.translateToString(true)
      if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text
      else lines.push(text)
    }
    while (lines.length > 0 && !lines[lines.length - 1]!.trim()) lines.pop()
    return lines.slice(-count)
  }

  dispose() {
    if (this.#disposed) return
    this.#disposed = true
    this.#terminal.dispose()
    for (const done of this.#waiting) done()
  }
}

export function trimRows(rows: string[]) {
  const copy = [...rows]
  while (copy.length > 0 && !copy[copy.length - 1]!.trim()) copy.pop()
  return copy
}
