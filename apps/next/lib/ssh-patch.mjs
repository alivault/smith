// Remove once MachineHost can dial TCP on the machine. Only the kept SSH
// host sees its prepared target. No credential, path or arguments cross RPC.
export function patchSSH(patch) {
  patch("plugins/ssh/connector.ts", [
    [
      "import type { Context, FolderPath",
      `import { spawn } from "node:child_process";
import { sshArguments } from "@earendil-works/pi-roam/v1/server";
import type { Context, FolderPath`,
    ],
    [
      "host: { env, hidden: [], platform, home, uploads, terminals, fetch: http.fetch },",
      `host: { env, hidden: [], platform, home, uploads, terminals, fetch: http.fetch,
   smithTunnel: {signal: lifetime.signal, dial(port: number) {
    lifetime.signal.throwIfAborted();
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid port");
    return spawn("ssh", ["-W", "127.0.0.1:" + port, ...sshArguments(target)], {stdio:["pipe","pipe","ignore"]});
   }}
  },`,
    ],
    [
      "const http = connectionFetch(connection);",
      "const http = connectionFetch(connection);\n const lifetime = new AbortController();",
    ],
    ["http.close();", "lifetime.abort();\n   http.close();"],
  ])
}
