import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs, stripVTControlCharacters } from "node:util"

export const legacyUsage = `  legacy list SNAPSHOT [--before N] [--limit N] [--json]
  legacy show SNAPSHOT AGENT_ID [--after N] [--limit N] [--json]
  legacy attach SNAPSHOT [--dir PATH]  Allow private, read-only browsing by the signed-in machine owner
  legacy detach [--dir PATH]           Forget the path without deleting the snapshot`

// Offline only: never give a web caller or a model a server-side path reader.
export async function legacy(args) {
  const {
    values,
    positionals: [verb, file, id, ...extra],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      dir: { type: "string" },
      before: { type: "string" },
      after: { type: "string" },
      limit: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  })
  if (values.help) return console.log(legacyUsage)
  if (verb === "attach" || verb === "detach") {
    if (
      values.dir?.trim() === "" ||
      Object.keys(values).some((key) => key !== "dir") ||
      id !== undefined ||
      extra.length ||
      (verb === "attach" ? !file : file !== undefined)
    )
      throw new Error(legacyUsage)
    const dir = resolve(values.dir ?? join(homedir(), ".smith-next"))
    const { configureArchive, clearArchive } =
      await import("../plugins/smith/archive/config.mjs")
    if (verb === "attach") {
      configureArchive(dir, file)
      console.log(
        "Snapshot attached. Open Legacy archive as the signed-in machine owner. Text may contain private information."
      )
    } else {
      clearArchive(dir)
      console.log("Archive detached. Snapshot unchanged.")
    }
    return
  }
  if (
    values.dir !== undefined ||
    !file ||
    extra.length ||
    !["list", "show"].includes(verb) ||
    (verb === "list"
      ? id !== undefined || values.after !== undefined
      : !id || values.before !== undefined)
  )
    throw new Error(legacyUsage)
  const page = {}
  for (const key of ["before", "after", "limit"]) {
    if (values[key] === undefined) continue
    if (
      !/^[1-9]\d*$/.test(values[key]) ||
      !Number.isSafeInteger(Number(values[key]))
    )
      throw new Error(legacyUsage)
    page[key] = Number(values[key])
  }
  const { listLegacyAgents, readLegacyAgent } =
    await import("./import/index.mjs")
  const result =
    verb === "list"
      ? listLegacyAgents(file, page)
      : readLegacyAgent(file, id, page)
  if (values.json) return console.log(JSON.stringify(result))
  if (result.agents) {
    for (const row of result.agents)
      console.log(row.id, JSON.stringify(row.name))
  } else {
    console.log(result.agent.id, JSON.stringify(result.agent.name))
    for (const row of result.messages)
      console.log(
        `\n[${row.role}]\n${stripVTControlCharacters(row.text).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")}`
      )
  }
  if (result.next !== null)
    console.error(
      "Next page:",
      verb === "list" ? "--before" : "--after",
      result.next
    )
}
