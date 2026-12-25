import { homedir } from "node:os"
import { resolve, join } from "node:path"
import { parseArgs } from "node:util"
import { client } from "./api.mjs"
import { store, mappingFor } from "./store.mjs"
import { listen } from "./webhook.mjs"

export function createLinear(dir, options = {}) {
  const storage = store(dir)
  const api = client(storage, options)
  function installation() {
    const account = storage.current()
    if (account && account.clientId === storage.config()?.clientId)
      return account.install
  }
  function status() {
    const config = storage.config(),
      account = storage.current()
    const connected = !!account && account.clientId === config?.clientId
    return {
      connected,
      ...(connected
        ? {
            organizationId: account.organizationId,
            appUserId: account.appUserId,
          }
        : {}),
      webhookPort: config?.webhookPort,
      mappings: config?.mappings ?? [],
    }
  }
  return {
    ...api,
    status,
    installation,
    workspaceFor(issue) {
      const current = status()
      if (current.connected)
        return mappingFor(current.mappings, issue)?.workspace
    },
    listen: (onEvent, onInvalidated) =>
      listen(storage, onEvent, onInvalidated, options.makeServer),
  }
}

export const linearUsage =
  "  linear login|status|logout [--dir PATH]  Manage the optional Linear app account"
export async function linear(args) {
  let parsed
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        dir: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    })
  } catch {
    throw new Error(linearUsage)
  }
  const {
    values,
    positionals: [verb, ...extra],
  } = parsed
  if (values.help) return console.log(linearUsage)
  if (
    !["login", "status", "logout"].includes(verb) ||
    extra.length ||
    values.dir?.trim() === ""
  )
    throw new Error(linearUsage)
  const service = createLinear(
    resolve(values.dir ?? join(homedir(), ".smith-next"))
  )
  if (verb === "login") {
    console.log(
      "Opening Linear in your browser. Complete login within two minutes."
    )
    await service.login()
    return console.log("Linear connected.")
  }
  if (verb === "logout") {
    const revoked = await service.logout()
    return console.log(
      revoked
        ? "Linear logged out."
        : "Linear disconnected locally. Revocation unconfirmed; revoke access in Linear."
    )
  }
  console.log(JSON.stringify(service.status(), null, 2))
}
