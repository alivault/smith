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
export {
  answerQuestionIn,
  askAndWait,
  QuestionsDoc,
  type Question,
  type QuestionAnswer,
  type QuestionsState,
} from "../core/questions.ts"
export type { StateProvider } from "../core/agent-state.ts"
export type { AgentJob } from "../core/agent-features.ts"
export { agentIdOf, conversationOf } from "../core/agent-id.ts"
export {
  deleteJobLog,
  jobLogPath,
  jobLogParts,
  plainLine,
  plainText,
  readLogTailLines,
  readLogTailRaw,
  scanLogLines,
} from "../services/job-log.ts"
export { DevServerScanner, findLocalUrls } from "../services/dev-server-url.ts"
export {
  BrowserManager,
  formatSnapshot,
  type AgentBrowser,
  type BrowserTab,
  type SavedDownload,
} from "../services/browser.ts"
export {
  jobScopesAvailable,
  scopeLimits,
  stopScope,
  validSize,
} from "../services/containment.ts"
export { formatBytes, jobResources } from "../services/resources.ts"
export { loginShell } from "../services/terminal.ts"
export type { JobHandlers } from "../services/terminal.ts"
export type { PtyEnd } from "../services/pty-backend.ts"
export {
  ImageIndex,
  imagesOf,
  type IndexedImage,
  type IndexedRequest,
} from "../services/image-index.ts"
// The client shows these user messages as notices, not as prompts. Both sides
// use this one file; it has no imports.
export { parseAgentNotice } from "../../../src/lib/smith/agent-notice.ts"
export { badRequest, stringField } from "../http.ts"
export {
  branchChanges,
  branches,
  cachedGit,
  clearGitCache,
  git,
  gitAllowFailure,
  insideWorkTree,
  NO_CHANGES,
  validateRefName,
  validateRelative,
  validateRevision,
  type GitOutput,
} from "../services/git.ts"
