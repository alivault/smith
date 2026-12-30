import type { HostBridge } from "../src/extensions/host.ts"
import { createJobsExtension } from "../src/plugins/builtin/jobs/plugin.ts"
import { pluginServicesForTest } from "./plugin-services.ts"

export function jobsForTest(host: HostBridge, dataDir: string) {
  return createJobsExtension(pluginServicesForTest(host, dataDir))
}
