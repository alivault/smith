/**
 * What this server can do, by name: for its manifest
 * (`/api/client/manifest`) and for its own machine in the hub's list. A web
 * client can be older or newer than the server, so it shows a view only when
 * the server has the feature of the view.
 */
const FEATURES = [
  "durable-agents",
  "server-restart",
  "self-update",
  "self-update-version",
  "agent-index",
  "conversation",
  "paginated-conversation-history",
  "conversation-history-after",
  "state-sync",
  // A page of the window can cover the agent (`/api/agent/cover`).
  "agent-cover",
  "sse-replay",
  "prompt",
  "prompt-queue",
  "agent-mutations",
  "conversation-tree",
  "model-selection",
  "thinking-selection",
  "default-model",
  "compaction",
  "directory-discovery",
  "path-completions",
  "project-files",
  "git-status",
  "git-watch",
  // This server has the Git plugin, also while it is off. A server
  // without this name is older: it has git, but no plugin for it.
  "git-plugin",
  "native-pty",
  "terminal-replay",
  "native-highlighting",
  "pi-performance-settings",
  "provider-auth",
  "provider-usage",
  "extension-ui-bridge",
  "static-spa",
  "plugin-settings",
  "system-prompt-preview",
  "ask-user",
  "subagents",
  "worktrees",
  "push-notifications",
  "browser",
  "browser-cookie-import",
  "browser-color-scheme",
  "user-tab",
  "tool-profiles",
  "machine-hub",
  "preview-tunnel",
  "preview-reverse",
  "github-issues",
  "github-prs",
  "github-pr-writes",
  "github-live",
  "github-pr-actions",
  "github-actions",
  "project-move",
  "projects-overview",
  "machine-setup",
  "tailscale-devices",
  "apns-push",
  "linear",
  "system-resources",
] as const

/** The features of Smith itself, and of the plugins that are loaded. */
export function serverFeatures(plugins: { features(): readonly string[] }) {
  return [...new Set<string>([...FEATURES, ...plugins.features()])]
}
