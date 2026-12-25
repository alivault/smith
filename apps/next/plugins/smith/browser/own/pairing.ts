import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"
import { readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const lifetime = 10 * 60_000
const tries = 5
// No 0/O, 1/I/L: easy to read and type. 32 letters would not be a power of two
// here, so letters are drawn until one fits evenly.
const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

type Paired = {
  id: string
  name: string
  /** sha256 of the token. The token itself is only in the extension. */
  token: string
  deviceKey?: string
  since: number
  seen?: number
}
const hash = (token: string) => createHash("sha256").update(token).digest()

/** The Chrome extensions a person let in, and the code that lets one in. */
export class Pairings {
  readonly #file: string
  readonly #now: () => number
  #paired: Paired[]
  #code: { code: string; until: number; tries: number } | undefined

  constructor(dataDir: string, now: () => number = Date.now) {
    this.#file = join(dataDir, "smith-chrome.json")
    this.#now = now
    this.#paired = this.#read()
  }
  #read(): Paired[] {
    try {
      const { paired } = JSON.parse(readFileSync(this.#file, "utf8"))
      return Array.isArray(paired)
        ? paired.filter(
            (each) =>
              typeof each?.id === "string" &&
              /^[0-9a-f]{64}$/.test(each.token) &&
              typeof each.name === "string"
          )
        : []
    } catch {
      return []
    }
  }
  #write() {
    const temp = `${this.#file}.${randomBytes(6).toString("hex")}`
    writeFileSync(temp, JSON.stringify({ paired: this.#paired }), {
      mode: 0o600,
    })
    renameSync(temp, this.#file)
  }
  list() {
    return this.#paired.map(({ token: _, deviceKey: _key, ...each }) => each)
  }
  /** A new code, in place of the one before it. */
  code() {
    let code = ""
    while (code.length < 8)
      for (const byte of randomBytes(16))
        if (code.length < 8 && byte < 256 - (256 % letters.length))
          code += letters[byte % letters.length]
    const until = this.#now() + lifetime
    this.#code = { code, until, tries: 0 }
    return { code, until }
  }
  pair(given: string, name: string) {
    const now = this.#code
    if (!now || now.until < this.#now())
      throw new Error(
        "The code expired. Make a new one in Smith: Settings → Browser."
      )
    const typed = given.replace(/[\s-]/g, "").toUpperCase()
    if (
      typed.length !== now.code.length ||
      !timingSafeEqual(hash(typed), hash(now.code))
    ) {
      if (++now.tries >= tries) this.#code = undefined
      throw new Error("The code is not correct.")
    }
    this.#code = undefined
    const token = randomBytes(32).toString("base64url")
    const paired: Paired = {
      id: randomUUID(),
      name: clean(name) || "Chrome",
      token: hash(token).toString("hex"),
      since: this.#now(),
    }
    this.#paired.push(paired)
    this.#write()
    return { id: paired.id, name: paired.name, token }
  }
  verify(token: string, name: string) {
    const wanted = hash(token)
    const found = token
      ? this.#paired.find((each) =>
          timingSafeEqual(Buffer.from(each.token, "hex"), wanted)
        )
      : undefined
    if (!found) return
    found.seen = this.#now()
    found.name = clean(name) || found.name
    this.#write()
    return { id: found.id, name: found.name }
  }
  // A different device credential per extension and sign-in. The browser
  // never holds it. Revoking either side cuts off subsequent requests.
  device(id: string, signIn: string) {
    const paired = this.#paired.find((item) => item.id === id)
    if (!paired || !signIn) throw new Error("Pair Chrome first.")
    if (!paired.deviceKey) {
      paired.deviceKey = randomBytes(32).toString("hex")
      this.#write()
    }
    return createHmac("sha256", paired.deviceKey).update(signIn).digest("hex")
  }
  remove(id: string) {
    const left = this.#paired.filter((each) => each.id !== id)
    if (left.length === this.#paired.length) return false
    this.#paired = left
    this.#write()
    return true
  }
}
export const clean = (text: unknown, max = 64) =>
  typeof text === "string"
    ? text
        .replace(/[\p{Cc}\p{Cf}]/gu, "")
        .trim()
        .slice(0, max)
    : ""
