import { createRegistry, type Harness } from "@earendil-works/pi-durable"

import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import type { HostBridge } from "../src/extensions/host.ts"
import { createJobsExtension } from "../src/plugins/builtin/jobs/plugin.ts"
import { createPluginServices } from "../src/plugins/host.ts"

/**
 * The Jobs extension with plugin services whose harness is bound after the
 * harness exists, as the HostBridge is in the tests.
 */
export function jobsForTest(host: HostBridge, dataDir: string) {
  const harness = {
    snapshot: (...args: unknown[]) =>
      host
        .ready()
        .then((services) =>
          (
            services.harness.snapshot as unknown as (
              ...args: unknown[]
            ) => unknown
          ).apply(services.harness, args)
        ),
    commit: (...args: unknown[]) =>
      host
        .ready()
        .then((services) =>
          (
            services.harness.commit as unknown as (
              ...args: unknown[]
            ) => unknown
          ).apply(services.harness, args)
        ),
    conversation: (...args: unknown[]) =>
      host
        .ready()
        .then((services) =>
          (
            services.harness.conversation as unknown as (
              ...args: unknown[]
            ) => unknown
          ).apply(services.harness, args)
        ),
    abortTask: (...args: unknown[]) =>
      host
        .ready()
        .then((services) =>
          (
            services.harness.abortTask as unknown as (
              ...args: unknown[]
            ) => unknown
          ).apply(services.harness, args)
        ),
  } as unknown as Harness
  const services = createPluginServices({
    harness,
    registry: createRegistry(),
    settings: () => {
      const current = host.current
      return current
        ? ({ ...current.settings() } as Readonly<Record<string, unknown>>)
        : ({ ...DEFAULT_SETTINGS } as Readonly<Record<string, unknown>>)
    },
    dataDir,
    host,
  })
  return createJobsExtension(services)
}
