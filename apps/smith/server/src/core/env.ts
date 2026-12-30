import { homedir } from "node:os"

import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node"

export function executionEnv(cwd: string | undefined) {
  return new NodeExecutionEnv({ cwd: cwd ?? homedir() })
}
