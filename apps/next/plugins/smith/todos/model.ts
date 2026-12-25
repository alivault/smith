import { type Change, type Item, limit } from "./contract.ts"

type List = { nextId: number; items: Item[]; applied: string[] }

// Both the pane and the agent edit the same transaction draft. Keep IDs unique
// across replacements, so a stale pane action cannot modify a different item.
export function apply(list: List, change: Change, call?: string) {
  if (change.op === "list" || (call && list.applied.includes(call))) return
  const activate = (item: Item) => {
    if (item.status !== "active") return
    for (const other of list.items) {
      if (other.id !== item.id && other.status === "active")
        other.status = "pending"
    }
  }
  switch (change.op) {
    case "set":
    case "add": {
      const inputs =
        change.items ??
        (change.op === "add" && change.text
          ? [{ text: change.text, status: change.status, note: change.note }]
          : undefined)
      if (!inputs?.length) throw new Error("Supply a non-empty items array.")
      if (change.op === "set") list.items = []
      if (inputs.length + list.items.length > limit)
        throw new Error(`At most ${limit} todos per session.`)
      for (const input of inputs) {
        const note = input.note?.trim()
        const item = {
          id: String(list.nextId++),
          text: input.text.trim(),
          status: input.status ?? "pending",
          ...(note ? { note } : {}),
        }
        activate(item)
        list.items.push(item)
      }
      break
    }
    case "remove":
    case "update": {
      const index = list.items.findIndex((item) => item.id === change.id)
      const item = list.items[index]
      if (!item)
        throw new Error("No such todo. List the todos to get current IDs.")
      if (change.op === "remove") list.items.splice(index, 1)
      else {
        if (change.status) item.status = change.status
        if (change.text) item.text = change.text.trim()
        if (change.note !== undefined) {
          if (change.note.trim()) item.note = change.note.trim()
          else delete item.note
        }
        activate(item)
      }
      break
    }
    case "clear":
      list.items =
        change.scope === "all"
          ? []
          : list.items.filter((item) => item.status !== "done")
      break
  }
  if (call) {
    list.applied.push(call)
    if (list.applied.length > 100) list.applied.shift()
  }
}

export function format(items: readonly Item[]) {
  if (!items.length) return "The todo list is empty."
  return items
    .map(
      (item) =>
        `${item.id}. [${item.status}] ${item.text}${item.note ? ` — ${item.note}` : ""}`
    )
    .join("\n")
}
