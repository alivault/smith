import type { Binding } from "./contract.ts"
export const shell = "smith_sandbox_bash"
export type Policy =
  | { mode: "unbound" | "full" }
  | { mode: "restricted"; binding: Binding }

// Called inside one document transaction. The first gate and a racing bind
// cannot both win. There is no transition out of either committed policy.
export function lock(current: Policy, binding?: Binding): Policy {
  if (current.mode === "unbound")
    return binding ? { mode: "restricted", binding } : { mode: "full" }
  if (binding) throw new Error("Smith profile is already locked")
  if (current.mode !== "restricted" && current.mode !== "full")
    throw new Error("Invalid Smith profile")
  return current
}

export function decision(policy: Policy, tool: string, nested: boolean) {
  if (policy.mode === "full") return tool === shell ? "deny" : "allow"
  if (policy.mode !== "restricted" || nested) return "deny"
  if (policy.binding.name === "builder") {
    // Builder intentionally allows an unsandboxed shell. Restrict the native
    // tool surface, without implying network isolation or a filesystem jail.
    switch (tool) {
      case "read":
      case "write":
      case "edit":
      case "bash":
        return tool
      case "job_start":
      case "job_stop":
      case "job_output":
      case "job_list":
        return "bash"
      case "todo":
      case "reply":
      case "ask_user":
        return "allow"
      default:
        return "deny"
    }
  }
  switch (tool) {
    case "todo":
    case "ask_user":
    case "reply":
      return "allow"
    case "read":
      return "read"
    case shell:
      return "bash"
    default:
      return "deny"
  }
}

export function permits(
  binding: Pick<Binding, "folder" | "machine">,
  tool: "read" | "bash" | "write" | "edit",
  access: {
    location?: { machine: string; folder: string }
    work: boolean
    use: boolean
    disabled?: readonly string[]
  }
) {
  return (
    access.location?.machine === binding.machine &&
    access.location.folder === binding.folder &&
    access.work &&
    access.use &&
    Array.isArray(access.disabled) &&
    !access.disabled.includes(tool)
  )
}
