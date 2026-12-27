/**
 * Helpers and types that Smith's built-in plugins may import.
 *
 * This module is the plugin-facing side of the boundary. The core itself
 * imports `core/toolkit.ts`; plugins reach the same helpers here, together
 * with only the pieces that make sense to a plugin.
 */
export {
  clip,
  cwdOf,
  errorResult,
  formatDuration,
  json,
  parseDuration,
  posixShell,
  runCommand,
  tail,
  textResult,
  type CommandResult,
} from "../core/toolkit.ts"
export { StringEnum } from "../core/schema.ts"
export type { StateProvider } from "../core/agent-state.ts"
