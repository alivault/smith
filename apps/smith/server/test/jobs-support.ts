import type { HostBridge } from "../src/extensions/host.ts"
import { createJobsExtension } from "../src/plugins/builtin/jobs/plugin.ts"
import { pluginServicesForTest } from "./plugin-services.ts"

/**
 * The Jobs extension with plugin services whose harness is bound after the
 * harness exists, as the HostBridge is in the tests.
 */
export function jobsForTest(host: HostBridge, dataDir: string) {
  return createJobsExtension(pluginServicesForTest(host, dataDir))
}
