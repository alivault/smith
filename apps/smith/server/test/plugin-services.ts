import { createRegistry, type Harness } from "@earendil-works/pi-durable"

import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import type { HostBridge } from "../src/extensions/host.ts"
import { createPluginServices } from "../src/plugins/host.ts"

/**
 * Plugin services whose Harness is bound after it exists, as HostBridge is
 * bound after extensions are created in the tests.
 */
export function pluginServicesForTest(host: HostBridge, dataDir: string) {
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
  return createPluginServices({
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
}
