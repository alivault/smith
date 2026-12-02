import { describe, expect, test } from "vite-plus/test"

import type { MachineInfo } from "@/features/smith/machine-store"
import {
  canRepairMachine,
  keyTypeLabel,
  machineNeedsApproval,
  labelFromTarget,
  problemText,
  promptTitle,
  setupStepRows,
  tailnetCandidates,
  tailnetTarget,
  targetProblem,
  tailscaleApproval,
  type SetupJob,
} from "@/features/smith/machine-setup"
import type { TailscaleDevice } from "@/lib/smith/api"
import { moveResultText, projectName } from "@/features/smith/move-project"

const job = (steps: SetupJob["steps"]): SetupJob => ({
  id: "s_1",
  kind: "add",
  machineId: "m_abc123",
  label: "box",
  target: "ali@box",
  dataDir: null,
  state: "running",
  steps,
  log: [],
  startedAt: 0,
})

const machine = (partial: Partial<MachineInfo>): MachineInfo => ({
  id: "m_abc123",
  label: "box",
  target: "ali@box",
  dataDir: null,
  enabled: true,
  state: "attention",
  since: 0,
  ...partial,
})

describe("machine setup", () => {
  test("the step list hides the install step until it runs", () => {
    const rows = setupStepRows(
      job([
        { id: "ssh", state: "done", detail: "ali@box" },
        { id: "node", state: "running" },
        { id: "smith", state: "pending" },
        { id: "install", state: "pending" },
        { id: "start", state: "pending" },
        { id: "connect", state: "pending" },
      ])
    )
    expect(rows.map((row) => row.id)).toEqual([
      "ssh",
      "node",
      "smith",
      "start",
      "connect",
    ])
    expect(rows[0]).toEqual({
      id: "ssh",
      state: "done",
      label: "Connected with SSH",
      detail: "ali@box",
    })
    expect(rows[1]!.label).toBe("Looking for Node.js…")
    expect(rows[2]!.label).toBe("Find Smith")
    const installing = setupStepRows(
      job([{ id: "install", state: "running", detail: "Smith 3.2.0" }])
    )
    expect(installing[0]!.label).toBe("Installing Smith…")
    const missing = setupStepRows(job([{ id: "smith", state: "skipped" }]))
    expect(missing[0]!.label).toBe("Smith needs an install")
  })

  test("prompts have a title and a button", () => {
    expect(
      promptTitle(
        {
          id: "p",
          kind: "host-key",
          text: "",
          host: "box.example",
          port: 22,
          keyType: "ssh-ed25519",
          fingerprint: "SHA256:x",
        },
        "box"
      )
    ).toEqual({ title: "Trust the host key of box.example?", confirm: "Trust" })
    expect(
      promptTitle(
        { id: "p", kind: "install", text: "", version: "3.2.0" },
        "box"
      )
    ).toEqual({ title: "Install Smith 3.2.0 on box?", confirm: "Install" })
    expect(keyTypeLabel("ecdsa-sha2-nistp256")).toBe("ECDSA")
  })

  test("targets give labels and are checked", () => {
    expect(labelFromTarget("ali@workbox.tail1234.ts.net")).toBe("workbox")
    expect(labelFromTarget("ssh://ali@box:2222")).toBe("box")
    expect(labelFromTarget("100.1.2.3")).toBe("100.1.2.3")
    expect(targetProblem("")).toBeDefined()
    expect(targetProblem("-oProxyCommand=x")).toBeDefined()
    expect(targetProblem("a b")).toBeDefined()
    expect(targetProblem("ali@box")).toBeUndefined()
  })

  test("repair is for sign-in, stopped, and setup problems", () => {
    expect(
      problemText(
        "SSH needs your input for box. Run: smith machine reconnect box"
      )
    ).toBe("SSH needs your input for box.")
    expect(problemText("Smith is not running on box.")).toBe(
      "Smith is not running on box."
    )
    const auth = { kind: "auth" as const, message: "x" }
    expect(canRepairMachine(machine({ problem: auth }))).toBe(true)
    expect(
      canRepairMachine(machine({ problem: { kind: "stopped", message: "x" } }))
    ).toBe(true)
    expect(
      canRepairMachine(machine({ problem: { kind: "update", message: "x" } }))
    ).toBe(false)
    expect(canRepairMachine(machine({ problem: auth, enabled: false }))).toBe(
      false
    )
    expect(canRepairMachine(machine({ problem: auth, state: "online" }))).toBe(
      false
    )
    expect(canRepairMachine(machine({ id: "local", problem: auth }))).toBe(
      false
    )
  })

  test("a Tailscale SSH check needs approval, not a repair", () => {
    const url = "https://login.tailscale.com/a/l50e25742b22e7"
    const check = {
      kind: "auth" as const,
      reason: "tailscale-check",
      message: "Tailscale SSH needs approval to reach box.",
      detail: `# Tailscale SSH requires an additional check.\n# To authenticate, visit: ${url}`,
      url,
    }
    expect(machineNeedsApproval(machine({ problem: check }))).toEqual({ url })
    expect(canRepairMachine(machine({ problem: check }))).toBe(false)
    expect(
      machineNeedsApproval(machine({ problem: check, state: "online" }))
    ).toBeUndefined()
    expect(problemText(check.message)).toBe(
      "Tailscale SSH needs approval to reach box."
    )
    // An older hub: raw lines, kind "error", state "connecting".
    const old = {
      kind: "error" as const,
      message: `# To authenticate, visit: ${url}`,
      detail: check.detail,
    }
    expect(problemText(old.message)).toBe("Tailscale SSH needs approval.")
    expect(
      machineNeedsApproval(machine({ problem: old, state: "connecting" }))
    ).toEqual({ url })
    expect(tailscaleApproval({ message: "Permission denied" })).toBeUndefined()
    expect(
      tailscaleApproval({ reason: "tailscale-check", message: "x" })
    ).toEqual({})
  })

  test("a project move gives a short result", () => {
    expect(projectName("/Users/ali/code/smith/")).toBe("smith")
    expect(
      moveResultText({
        from: "/a/old",
        to: "/b/new",
        documents: 3,
        tasks: 0,
        files: [],
        worktrees: [
          { path: "/w/1", ok: true },
          { path: "/w/2", ok: false, error: "not a repo" },
        ],
      })
    ).toBe(
      "Moved old to /b/new. Repaired 1 worktree. Could not repair 1 worktree: not a repo"
    )
  })

  test("the tailnet list offers online computers that are not machines yet", () => {
    const device = (
      name: string,
      os: string,
      online = true,
      ips: Array<string> = []
    ): TailscaleDevice => ({
      id: name,
      name,
      dnsName: `${name}.tail1.ts.net`,
      os,
      online,
      ips,
      smith: null,
    })
    const devices = [
      device("asahi", "linux"),
      device("oasis", "linux", false),
      device("iphone", "iOS"),
      device("pixel", "android"),
      device("macbook-pro", "macOS"),
      device("server", "macOS"),
      device("box", "linux", true, ["100.64.0.9"]),
      device("studio", "macOS"),
    ]
    const names = tailnetCandidates(devices, "macbook-pro.tail1.ts.net", [
      { target: "ali@server" },
      { target: "ssh://root@100.64.0.9:2222" },
      { target: "studio.tail1.ts.net" },
    ]).map((entry) => entry.name)
    expect(names).toEqual(["asahi"])
  })

  test("a tailnet device keeps the user of the target", () => {
    expect(tailnetTarget("", "asahi")).toBe("asahi")
    expect(tailnetTarget("box", "asahi")).toBe("asahi")
    expect(tailnetTarget("ali@", "asahi")).toBe("ali@asahi")
    expect(tailnetTarget("ali@box", "asahi")).toBe("ali@asahi")
    expect(tailnetTarget("ssh://root@box:22", "asahi")).toBe("root@asahi")
  })
})
