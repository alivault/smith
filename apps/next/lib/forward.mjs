import { parseArgs } from "node:util"

export const usage = `Usage: smith-next forward [user@]HOST --ports 5173,3000 [--ssh-port 22]
  Run on the computer with your browser, using an already trusted SSH host.
  This opens matching ports only on 127.0.0.1. It does not use the hub,
  SSH config aliases, saved Smith credentials or a public forward.
  Leave this terminal open. Ctrl+C closes the forwards.`

// One explicit foreground connection. No shell, login prompt, remote command,
// config hooks, proxy, multiplexing, remote listeners or host key enrollment.
export function forwardArgs(args) {
  let parsed
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: { ports: { type: "string" }, "ssh-port": { type: "string" } },
    })
  } catch {
    throw new Error(usage)
  }
  const { positionals, values } = parsed
  const host = positionals[0]
  if (
    positionals.length !== 1 ||
    host.length > 300 ||
    !/^(?:[a-zA-Z_][\w.-]{0,62}@)?[a-zA-Z0-9](?:[a-zA-Z0-9.-]{0,251}[a-zA-Z0-9])?$/.test(
      host
    ) ||
    host.includes("..")
  )
    throw new Error(usage)
  const sshPort = values["ssh-port"] ?? "22"
  const valid = (n) => /^[1-9]\d{0,4}$/.test(n) && Number(n) <= 65535
  const reserved = new Set([
    3141, 3142, 3143, 3149, 3150, 3151, 8799, 9222, 2375, 2376, 5432, 6379,
    27017,
  ])
  const ports = values.ports?.split(",") ?? []
  if (
    !valid(sshPort) ||
    !ports.length ||
    ports.length > 16 ||
    new Set(ports).size !== ports.length ||
    ports.some(
      (p) =>
        !valid(p) ||
        Number(p) < 1024 ||
        reserved.has(Number(p)) ||
        p === sshPort
    )
  )
    throw new Error(
      "Use up to 16 distinct development ports (1024–65535), not Smith or reserved service ports."
    )
  return {
    host,
    ports,
    argv: [
      "-F",
      "/dev/null",
      "-S",
      "none",
      "-N",
      "-T",
      "-n",
      "-x",
      "-a",
      "-o",
      "PermitLocalCommand=no",
      "-o",
      "BatchMode=yes",
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "UpdateHostKeys=no",
      "-o",
      "ConnectTimeout=10",
      "-o",
      "ServerAliveInterval=20",
      "-o",
      "ServerAliveCountMax=3",
      "-p",
      sshPort,
      ...ports.flatMap((port) => ["-L", `127.0.0.1:${port}:127.0.0.1:${port}`]),
      "--",
      host,
    ],
  }
}
export function forward(args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0]))
    return console.log(usage)
  const { host, ports, argv } = forwardArgs(args)
  if (
    process.platform === "win32" ||
    !process.execve ||
    !process.stdin.isTTY ||
    !process.stderr.isTTY
  )
    throw new Error("Use a foreground terminal with POSIX OpenSSH.")
  const executable = "/usr/bin/ssh"
  console.error(
    `Opening local development ports ${ports.join(", ")} via ${host}. Only use a trusted host. Other local programs can connect. Ctrl+C to stop.`
  )
  const env = Object.fromEntries(
    ["HOME", "USER", "LOGNAME", "LANG", "SSH_AUTH_SOCK"]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]])
  )
  process.execve(executable, [executable, ...argv], {
    ...env,
    PATH: "/usr/bin:/bin",
  })
}
