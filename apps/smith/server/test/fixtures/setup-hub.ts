/**
 * A hub for manual checks and screenshots of the machine setup dialog. No
 * SSH: the setup uses a scripted transport, and machines connect to this
 * hub itself. Bundle it like `local-hub.ts`, then run:
 *
 *   node setup-hub.mjs <data-dir> <port> <web-dir> <smith-server.mjs>
 *
 * SSH targets of the setup:
 *   hostkey@…    an unknown host key, then Smith is missing (install)
 *   password@…   SSH needs a password
 *   anything else: works, with Smith installed
 * Profiles with a target `broken@…` fail to connect (sign-in needed).
 */
import { Agent } from "node:http"

import { serverPaths } from "../../src/config.ts"
import type { MachineProfile } from "../../src/machines/profiles.ts"
import {
  isUnknownHostKey,
  type HostKey,
  type SetupTransport,
} from "../../src/machines/setup.ts"
import {
  TransportError,
  type ExecResult,
} from "../../src/machines/transport.ts"
import { startServer } from "../../src/server.ts"

const [dataDir, portText, webDir, cli] = process.argv.slice(2)
const port = Number(portText)
const STEP_MS = 700

/** The targets whose host key the user trusted: all transports share it. */
const trusted = new Set<string>()

const wait = (ms = STEP_MS) => new Promise((resolve) => setTimeout(resolve, ms))

/** The same protocol to this hub, with a scripted setup. */
class ScriptedTransport implements SetupTransport {
  readonly #profile: MachineProfile
  readonly #agent = new Agent({ keepAlive: true })
  #installed: boolean
  constructor(profile: MachineProfile, setup: boolean) {
    this.#profile = profile
    this.#installed = !(setup && profile.target.startsWith("hostkey@"))
  }
  async connect() {
    const target = this.#profile.target
    if (target.startsWith("broken@"))
      throw new TransportError(
        `${target}: Permission denied (publickey).`,
        255,
        `${target}: Permission denied (publickey).`
      )
    await wait()
    if (target.startsWith("password@"))
      throw new TransportError(
        `${target}: Permission denied (publickey,password).`,
        255,
        `${target}: Permission denied (publickey,password).`
      )
    if (target.startsWith("hostkey@") && !trusted.has(target))
      throw new TransportError(
        "Host key verification failed.",
        255,
        "No ED25519 host key is known for demo.example and you have requested strict checking.\nHost key verification failed."
      )
  }
  async unknownHostKey(error: unknown): Promise<HostKey | undefined> {
    if (!(error instanceof TransportError)) return undefined
    if (!isUnknownHostKey(`${error.message}\n${error.stderr}`)) return undefined
    return {
      host: "demo.example",
      port: 22,
      keyType: "ssh-ed25519",
      fingerprint: "SHA256:Xp4b2kq9V3wZ1mY7tN0cR8sL5uE6fG2hJ4aK9dQ3oPw",
    }
  }
  async trustHostKey() {
    await wait()
    trusted.add(this.#profile.target)
  }
  async exec(argv: string[]): Promise<ExecResult> {
    const command = argv.join(" ")
    if (argv[0] === "sh" && command.includes("npm install")) {
      await wait(2500)
      this.#installed = true
      return { code: 0, stdout: "", stderr: "" }
    }
    if (argv[0] === "sh") {
      await wait()
      return {
        code: 0,
        stdout: [
          "path=/usr/bin",
          "os=Linux",
          "node=/usr/local/bin v22.20.0",
          ...(this.#installed ? ["smith=/home/ali/.local/bin/smith"] : []),
        ].join("\n"),
        stderr: "",
      }
    }
    if (command.includes("--version")) {
      await wait()
      return { code: 0, stdout: "3.2.2\n", stderr: "" }
    }
    if (command.includes("--help"))
      return { code: 0, stdout: "smith serve --detach", stderr: "" }
    if (command.includes("status")) {
      await wait()
      return {
        code: 0,
        stdout: JSON.stringify({
          pid: 1,
          port,
          host: "127.0.0.1",
          version: "3.2.2",
        }),
        stderr: "",
      }
    }
    return { code: 0, stdout: "", stderr: "" }
  }
  async attach() {}
  endpoint() {
    return { host: "127.0.0.1", port }
  }
  agent() {
    return this.#agent
  }
  async close() {}
}

const server = await startServer({
  paths: serverPaths(dataDir!, webDir),
  host: "127.0.0.1",
  port,
  machineTransport: (profile) => new ScriptedTransport(profile, false),
  setupTransport: (profile) => new ScriptedTransport(profile, true),
  ...(cli ? { launcher: [process.execPath, cli] } : {}),
})
console.log(`setup hub at http://127.0.0.1:${server.port()}`)
process.on("SIGTERM", () => {
  void server.shutdown().then(() => process.exit(0))
})
