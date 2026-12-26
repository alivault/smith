# Smith Next

An independent prototype of Smith with native tab groups and draggable splits. It ships its own launcher, pins the Pi Roam runtime, and installs Smith's plugin in a dedicated data directory. No separate Roam install is required. This isn't an upgrade to a production Smith database.

## Run from the repository root

Use Node 26.15.1 or newer, pnpm 10.33, Git, and a recent browser with the Navigation API (Chrome 102+, Safari 26.2+, Firefox 147+).

```sh
pnpm install
pnpm next
```

Open the **one-time owner link** printed in the terminal. Keep it private. For a fresh link use `pnpm next login`. After signing in, return to the same host and port. The default port is 3143. Choose **Add a model provider** and complete the provider’s sign-in flow, then select **Make**. Use the folder button next to **Projects** to add a folder and **+** to start an agent there. The plugin's guide is in `plugins/smith/README.md`.

| Command                                                   | Effect                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `pnpm next status`                                        | Report the running server, port and workers                                                  |
| `pnpm next apply`                                         | Synchronize the bundled plugin and reload it                                                 |
| `pnpm next restart`                                       | Restart after an upgrade or config change                                                    |
| `pnpm next stop`                                          | Stop this instance, not production Smith                                                     |
| `pnpm next server`                                        | Run in the foreground                                                                        |
| `pnpm next start --dir /path/to/empty-directory --port 0` | Make a separate test instance on an available port; use that `--dir` for subsequent commands |

By default the launcher uses `~/.smith-next/`. It seeds `pi.json` once. Set `port` there for a persistent change. The managed plugin copy lives in `plugins/smith` under that directory. Edit the repository copy, not the installed one. The launcher refuses to adopt nonempty directories or overwrite edited plugin copies. The runtime can still use machine-level agent instructions, tools and services. Projects operate on real files, not copies. Do not point this at a production data directory or grant untrusted people access.

## Agent control

These commands talk to a running instance through its existing local owner channel. They do not start an HTTP service or print sign-in links. Use `node apps/next/bin/smith.mjs` instead of `pnpm next` in scripts that need clean stdout.

```sh
pnpm next machine list --json
pnpm next project list --json
pnpm next agent list
pnpm next agent search "failing test"
pnpm next agent start . "Investigate the failing test" --worktree
pnpm next agent send ID "Check the fix" --wait --timeout 120
pnpm next agent show ID --json
pnpm next agent answer ID QUESTION_ID "Grid" --wait
pnpm next agent read ID --last 10 --json
pnpm next agent wait ID
pnpm next agent stop ID
```

Start in the current folder or pass `--workspace ID` for a project's defaults. Use `--model PROVIDER/ID` to override its model. A message of `-` reads stdin. Busy agents receive follow-ups after the current turn. `agent send ID MESSAGE --steer` or MCP `send_message` with `steer: true` delivers at the next step instead; it doesn’t abort a running tool. Wait exits 0 for completion, 1 for failure or stop, 2 for a Smith question, and 3 for timeout. `--worktree` checks out committed HEAD on a new `smith/agent-…` branch under the data directory. It leaves dirty files behind and retains the checkout even on failure. Review and remove worktrees manually. This isolates file changes, **not** process permissions. Local Git hooks, user filters and network fetches are disabled for checkout.

For a pending question, `agent show ID --json` returns its exact ID, prompt and options. Answer with the option label, a JSON string array of labels for multiple choices, or text when allowed. Use `-` for stdin. A stale ID fails without sending a new message.

Pass `--machine ID` and an absolute folder to start on an eligible machine. The CLI only creates worktrees and runs restricted profiles on This device. Machine status is the last known status, not a connectivity test. An agent ID already identifies its machine; there is no separate hub routing flag for follow-ups.

### MCP

Run `smith-next mcp` as a **trusted local stdio** server, not through an HTTP proxy. From a checkout use `node /absolute/path/to/apps/next/bin/smith.mjs mcp`. It exposes `list_machines`, `list_projects`, `list_agents`, `search_agents`, `read_agent` (bounded chat history or an entry from search) and `wait_for_agent`. These can disclose private messages and project paths. `--allow-control` also lets this client start agents, send messages, answer specific questions with `answer_agent` and stop turns with your owner privileges. Use only with a client you would trust to run shell commands. The default wait is 60 seconds. Aborting a wait does not undo a submission.

### Agent options and jobs

Select **Worktree** or a tool profile on a new local project conversation. The CLI equivalent is `agent start FOLDER MESSAGE --profile read-only`. Full access is the normal native harness. The `builder` profile allows local file changes, unsandboxed shell and jobs, but does not expose browser or subagent management tools. Full-access main agents can use `worktree_create` and give the returned location to a native subagent. A shell guard discourages delegated `sudo` and pushes to default, protected or ambiguous targets. This is a guard against mistakes, not isolation. Read-only, reviewer and researcher currently share the same offline policy: read, ask, todo, reply, and the separate `smith_sandbox_bash` tool. A worker locks its selection for the whole session. It rejects other tools including ordinary shell, MCP and subagent spawning. The shell requires macOS Seatbelt or supported Linux bubblewrap; there is no unsandboxed fallback. These are tool restrictions, not a filesystem confidentiality boundary: files readable by your OS account can be visible to the model. The profile does not change your own permissions in Files or Terminals. Failed starts may leave an empty session or checkout; inspect before retrying.

The separate `researcher-web` profile is opt-in: create `smith-research.json` (mode 0600) containing an array of exact lowercase documentation hosts, for example `["docs.example.org"]`. Select **Researcher · approved HTTPS sites** in a new local session. This enables `fetch_content` on that main agent without changing the offline shell. The worker intersects the original host list with the current file on every request. Eligible sites must serve small, uncompressed text, Markdown, JSON or HTML via public IPv4 HTTPS on port 443. No redirects, query strings, login, or user cookies. Requests still disclose paths and your network address to the site; only approve trusted documentation hosts. Deleting the file blocks new requests; it cannot retract completed ones. Existing offline profiles never gain access.

To narrow a built-in profile, create `smith-profiles.json` (private regular file, mode 0600, in the data directory). Example:

```json
{
  "version": 1,
  "presets": [
    {
      "name": "no-publish",
      "base": "builder",
      "denyTools": ["job_start"],
      "denyCommands": ["git push", "npm publish"]
    }
  ]
}
```

Select the preset in a new local conversation or pass `--profile preset:no-publish`. The worker saves its rules alongside the base policy at creation. Editing or deleting the file does not alter an existing session. Command prefixes guard against mistakes, not hostile shell input: Builder still runs unsandboxed commands. Choose an offline base when that isn't appropriate.

The main agent can run `job_start`, `job_list`, `job_output` and `job_stop` when it has shell access. **Jobs** shows the current conversation's recent output and lets an authorized owner confirm a stop. Commands are not reissued if the worker loses track of their outcome. A lost job may still be running. Use Terminals when you need a long-lived interactive shell. Explicit `kept: true` jobs run `/bin/sh` in a shared native POSIX terminal, including its normal machine visibility and typing permissions. Timeout enforcement pauses if the supervisor is offline. Smith looks up the saved terminal on restart rather than rerunning a command; inspect Terminals if the result is unknown. `agent wait` waits for jobs that will notify the agent.

### Notifications

In the command menu, choose **Notification settings…**. Browser notifications require an open page. Web Push needs a secure context, a supported browser, the installed service worker, and an explicit opt-in for this owner sign-in. Keep `smith-push.json` private. For optional ntfy delivery, put `{"ntfy":"https://your-host/private-topic","silencePhoneAtComputer":true}` in `smith-notifications.json` under the data directory and restart. Treat the topic like a secret. Web Push is encrypted for the browser that gets it, so it names the agent and a press opens it. ntfy is not, so its topic only gets generic words. Neither has text of a conversation. Desktop activity can suppress phone delivery for ten minutes (on by default with Web Push alone). You can toggle silence, pause configured ntfy delivery and confirm a test from this menu. Host destinations are not exposed. Local preferences live in `smith-phone-preferences.json`. No native APNs client is included.

What counts as news is in `notifications/turns.ts`, for the page and for a push alike: a turn is told once, when the agent stops working. So not for each message of its queue, not while a subagent works, and not while its own timer or job will bring it back. A failure is told, a stop by a person is not. The agent that is open never gets a toast, only a system notification and the chime while the window is not in front. Reading an answer, here or on another device, takes its notice away. `ui/toast.tsx` has the toasts for all of Smith’s page code (`toast.success(…)`). It counts down by itself, because Base UI’s timer waits for the pointer or the focus to leave and can miss that. `node --test test/notices.mjs` checks all of this.

A full-access main agent can use `schedule` for a follow-up in the same conversation. **Timers** lists scheduled reminders and lets an authorized owner cancel remaining occurrences. Use a relative interval or absolute time up to 30 days out. Repeats require at least 10 seconds between runs and an explicit maximum of 20 occurrences. There is no indefinite cron schedule. `agent wait` includes pending timers; cancellation does not remove a delivered message.

## Localhost previews over SSH

When you open Smith at localhost on the computer running it, the **Browser** pane of a session on an SSH host can forward a development port without a command. Enter a port or localhost HTTP URL, select the session machine and confirm **Forward over SSH and open**. Smith listens on the same port on 127.0.0.1. Other local programs can connect. Use only trusted sites. **Close forward** in Browser or Machines stops it. Dropping the machine connection or restarting Smith also closes it. No public option. The SSH server must permit TCP forwarding.

When the browser is on another computer, for development servers on an **already trusted** SSH host, run `smith-next forward dev@build.example.org --ports 3000,5173` in a terminal on the computer running your browser. Select **This browser** and enter `http://localhost:5173/`. Leave the terminal open. Ctrl+C stops the connection. No Smith server is needed locally. Other local applications can reach the forwarded ports, so use only trusted development sites. Port conflicts stop the whole command.

The manual command uses direct foreground POSIX OpenSSH, not automatic reverse forwarding through a Smith hub. It uses `/usr/bin/ssh`, standard known hosts, default identity files or your SSH agent, not Smith’s keys or aliases from SSH config. Specify `--ssh-port` for a nonstandard SSH server port. It never enrolls a new host, prompts for passwords, starts a remote command or binds to a public interface. Smith and several service ports are reserved. No automatic port discovery, app pairing, or forwarding to other destinations.

## Agent browser

The **Browser** pane previews a URL. **Agent browser** instead shows the temporary Chrome instance that a full-access agent opened with its browser tool on This device. Viewing is opt-in. A signed-in owner with session Read and machine Use can watch a screenshot every few seconds. Choose **Actual size** to pan the original image in a narrow pane without sending input, or **Fit to pane** to view it all. With Send and Stop on the main conversation, **Take control** pauses only that browser tool, not the model, shell or other jobs. Click or tap the screenshot, scroll, or go back. The page can change between capture and input, so don't use this for sensitive actions. Do not enter secrets. The site, other authorized viewers and the agent after release can see the result.

**Release** confirms returning the same browser and its site data to the agent. **Discard** closes it. If you leave without releasing, the browser closes at the end of the two-minute control period rather than giving the model partial work. The timer counts down from your original request. New captures and zoom changes do not extend this period. If a call fails, check the outcome before acting again. There's no automatic replay, keyboard input, upload or access to your normal browser profile.

## Optional Linear bridge

Disabled by default. It does not import credentials, create a public route, or attach a webhook to the Smith web port. On a trusted host configure a separate Linear application and private mode-0600 `smith-linear.json` in the Smith Next directory with `clientId`, `clientSecret`, registered loopback `callbackPort`, a distinct `webhookPort`, `webhookSecret` and `mappings` (e.g. `[{"kind":"team","id":"LINEAR_TEAM_ID","workspace":"SMITH_PROJECT_ID"}]`). The OAuth callback is `http://127.0.0.1:PORT/linear/callback`. Run `smith-next linear login`, `linear status` or `linear logout` locally. Keep the account file private.

`smith-next linear listen` runs an interactive foreground bridge for signed `POST /linear/webhook` deliveries. It requires a separately managed HTTPS forward to **only** the dedicated webhook handler, not to the app or callback listener. Check the team, project, message and access before approving: issue text comes from other people and the created agent has full project tools. Requests and outbound replies need manual approval; approving a new task also sends a generic first thought. Keep the terminal private. The bridge records event identifiers before dispatch. An interrupted approval or uncertain delivery is not retried. It waits up to 60 seconds per turn, not a persistent unattended worker. Check longer-running tasks and unresolved questions in Smith. Stop listening with Ctrl+C.

## Edit a message

Choose **Edit on a new branch** under one of your own plain-text messages or open **Branches** from `+`. Confirm to fork just before the message. The native composer gets the text without sending it. If typing has already started, the pane holds a copy instead. Restore the original from the same pane. A switch changes the main conversation for everyone, not their files. Only the owner with Read, Send and Configure may do this. **Fork after message** preserves an existing user message, including images and mentions, or a completed reply without copying it into the composer. Editing messages with attachments or mentions, queued work and running agents is unsupported. Branches are not separate sessions. A concurrent send can still land on its original branch.

## Inspect an older Smith export offline

### Bring projects and agents over from Smith

`pnpm next import` copies the projects in Smith's sidebar and their agents, with their whole conversations, into the running Smith Next. `--dry-run` only counts. `--all` adds projects that you removed from Smith's sidebar. `--from PATH` reads another data folder than `~/.smith`.

- **Smith is only read.** The import works on a copy of its database and deletes that copy at the end. Smith can keep running, and nothing stays in step afterwards: the two copies of an agent go their own ways, so continue an agent in one of them.
- The import takes projects in sidebar order, keeping any order you already chose here. Drag projects within a machine or choose **Reorder projects** for the arrow buttons. The owner’s order is shared across devices. Clear search and filters first.
- **What comes along:** messages with their dates and pictures, steps and their results, summaries, todos, model and thinking level, folder (or its worktree), and the archive. A model that is not offered here becomes the usual one.
- **What stays:** jobs, timers, watches, queued messages, credentials, settings, and the conversations of finished subagents (their reports are in the conversation of the agent that started them). Agents of other machines stay there.
- It can run again. Agents that are here already are left alone. An agent that you removed here comes over again.
- The owner can search archived messages without restoring the agent. Choose **Restore and open** in the sidebar to continue.

For the browser, run `pnpm next legacy attach /absolute/path/to/snapshot.sqlite` and choose **Legacy archive → Browse**. Only the signed-in owner can browse the configured snapshot. It remains on disk; the server sends selected text to the browser. **Continue in composer** lets you preview one historical user entry and insert it as an unsent quote into the current empty composer. Review the text before sending. This does not restore the old run, replay tools or copy attachments. `pnpm next legacy detach` blocks further requests. Clear the view to remove already loaded text.

`pnpm next legacy list /absolute/path/to/snapshot.sqlite` and `pnpm next legacy show /absolute/path/to/snapshot.sqlite s123` read a standalone SQLite export, not a live data directory. Add `--json` for scripts. Page with `--limit`, `--before` for lists and `--after` for messages. This reads conversation-local user and assistant text only, without applying migrations or replaying tools. It omits likely secrets and markup but **is not anonymization**. Keep snapshots and output private. It does not reconstruct ancestors or enable resuming a conversation.

## UI development

Smith Next uses Roam’s web compiler, page React instance, shared Base UI primitives, and native layouts. Pin `react` and `react-dom` to the exact host versions together: npm can otherwise satisfy Lucide’s loose peer with a different patch, breaking the page before sign-in. `plugins/smith/ui/` adapts the production shadcn components (Button, tooltip, Kbd, Textarea, Input) and `cn`. Input uses a native input since the host doesn’t export Base UI Input. `appearance/appearance.css` supplies Smith’s Inter font, default light/dark tokens and native surface styling. `ui/theme.css` maps Tailwind 4 to those tokens. Mark the outermost Smith element with `data-smith-ui=""`, including separate portal roots. Use complete, static utility names and import named Lucide icons through `ui/icons.ts`.

`find/` searches one conversation: **Search conversation** in the command menu, ⌘F or Ctrl+F while the conversation has the focus, and a button in a phone’s title. The server reads a page of entries at a time as the person who asks (`scan.ts`), newest first, and answers with short excerpts. It finds messages and tool output, not thinking or tool arguments. Tool output opens at the message it came after, because only messages have an address. `scan.test.ts`, `test/phone-parts.mjs` and `test/steps.mjs` check it.

`appearance/bands.tsx` implements the public desktop `PaneTabBar` slot. It keeps the host’s `Tabs`, `PaneTab`, `PaneTabMenu`, layout band ref, insertion marks and pointer actions. Only an overflowing strip gets equal-width slots and paging arrows; the phone keeps the host’s pinned conversation, scroll row, close targets and drawer. Changes here need the extended browser run, not just the plugin type check.

Keep `marked-cjk-friendly` at 0.1.3 with `marked` 18.3.0 while using Elanor Markdown 0.3.0. In 0.1.4 its emphasis rule returns `false` to ask Marked for regular non-CJK emphasis, which Elanor’s bounded tokenizer treats as no match. This leaves literal asterisks in Markdown. The UI tests cover the actual resolved parser as well as the installed browser rendering. Review the pins on the next runtime upgrade.

`pnpm next apply` regenerates assets and reloads the plugin on a running Next. `start` and `restart` also regenerate them. `lib/ui.mjs` uses Tailwind’s compiler and scanner directly (no Vite server, separate CLI, preflight or global utility reset). Only `ui/icons.ts` and `ui/utils.ts` are prebundled for the web. The launcher writes them and `ui/generated.css` **only in the managed copy**; never edit the generated files there. Run `pnpm --filter @alivault/smith-next smoke` with `SMITH_NEXT_SCREENSHOTS` set to an output directory for light desktop and dark mobile visual checks.

### Which components to use

Use the shadcn components in `plugins/smith/ui`, adapted from production Smith: Button, Input, Textarea, Select, Switch, Checkbox, Badge, Tooltip, the row kit (`rows.tsx`) and the dialog (`dialog.tsx`, a centered dialog on a desktop and a sheet on a phone). Do not use Elanor for new controls. Three things keep the host's own screens on the same components:

- `ui/host.ts` replaces the host's row, sheet, confirmation, search and error tokens. Any plugin that describes its settings with `ValueRow`, `SwitchRow` and so on is drawn with ours.
- `elanor/` gives built-in plugins Smith's Button, IconButton, Input, TextArea, Search, Switch, Checkbox and Dropdown when they import Elanor's. It does the same for dropdown and context menus, popovers, tooltips and the command menu, and draws every one of the host's icon names with a Lucide icon (`icons.tsx`; a test fails when the host adds one). `commands.ts` puts each command under a heading. Its styles are in `@layer smith-controls`, so a screen's own layout always wins.
- `composer/field.tsx` lays out the composer's rows, and `usage/figures.tsx` is its one figures control. `models/index.tsx` is the dialog wherever a model is chosen, and `ui/file-icon.tsx` draws production's file icons. The editor inside the composer, the tabs and the file tree keep Elanor's internals: styled, not replaced.

### Pull requests, drafts and clones

- `github/pulls.ts` reads and changes pull requests through `gh api` and `gh pr edit`. Reviewer and label changes are one name at a time. Auto-merge asks GitHub to check the head commit. Deleting a merged branch uses `updateRefs` with the expected old commit so it cannot discard later work. Text goes in as literal fields. A review is one GraphQL document, because `gh` puts typed fields after text ones and so on another comment. `github/run.ts` is the one place that starts `gh`, which the test fixture replaces.
- `naming/` names an agent from its first message, as Smith does: from its words at once, then with one short request to the agent's own model, whose cost is added to that agent. Only an agent that still has the name Roam gave it from that message is renamed, once. An agent that was named that way before gets a short name the next time it runs. A name that someone chose stays.
- `writing/` drafts a commit subject or a pull request with the agent's own model and permissions, and adds the cost to that agent. The names of files such as `.env` are sent, never their contents. It needs `smithModels`, which `lib/conversation-patch.mjs` adds beside the image models that Roam gives plugins.
- `branches/copy.ts` clones an agent: every entry goes into a new session, with what one says about another pointed at the copy. A clone starts private, has the original's tool profile, and is removed if anything fails half way.

### An owner's own browser

`browser/own/` speaks the protocol of Smith's Chrome extension (`apps/chrome-extension/src/protocol.ts`), unchanged. `hub.ts` listens on the loopback address, on the port after Smith's, and only from when the first code is made. It accepts Chrome extensions that are paired, and one agent process with a one-time ticket; never a web page. `cookies.ts` is ported from production. `node lib/pack-extension.mjs` builds the extension into the package. `node --test test/own-chrome.mjs` checks all of it with the real extension and a throwaway Chrome for Testing.

To choose a tab from a phone or another computer, first enable **Remote tab sharing** in the connected Chrome extension’s Options. While an agent waits, open Smith over HTTPS or localhost as the owner, choose **Settings → Browser → Share a tab**, choose the extension and pair that sign-in with a code from Options. Check the agent, site and title before confirming. The agent gets control of that tab, including its sign-ins, not the list. Turning off remote sharing in Options revokes all paired devices and ends remote shares. The server derives a device credential for each sign-in from a private key in `smith-chrome.json`; keep this file private.

If Chrome itself runs on a different computer, install the same built extension folder there and forward the extension port shown by **Connect Chrome** to Smith over a trusted SSH connection (for example `smith-next forward dev@build.example.org --ports 3144` on the Chrome computer). Enter the localhost address exactly as shown. No public listener is needed.

### Compaction

`context/` is an override kind, like Code mode: one applies at a place, so Global, a project or a single agent can have its own. It lives in **Settings → Agent defaults** (**Context** in an agent's own settings). The level is a number of tokens and holds on every model with a larger window; `levels.ts` turns it into the reserve that Roam wants for each model in use. The worker reads the window of each model before a message starts, so a change applies to a running agent from its next message. Without a level the numbers are the host's own, and a test holds them to the installed version. The context meter marks where compaction starts.

### Limits, usage and memory

- `limits/` is an override kind like compaction: how many subagents of an agent may run at once (6), and which private files a new worktree gets (`.env*`). The limit is checked before a start, and counts starts that are on their way, so several at the same moment can't pass it. Files are copied only from the project's top folder, only plain ones up to 1 MB, never through a link and never over a file of the checkout. The start screen, an agent's `worktree_create` and `agent start --worktree` all use it.
- `usage/` shows how much of a Claude or ChatGPT subscription is used, for the owner. The server asks at most once a minute for each account, with the sign-in that provider has in Smith Next, and sends it only to that provider's fixed address without following redirects. A provider with an API key or an address of its own shows nothing. Unlike production, it never reads sign-ins of Claude Code or Codex from the machine. The page gets percentages and reset times only.
- `resources/` reads the system's process list for the owner and answers totals by kind, never commands or names.
- `settings/override.tsx` has the form that "Change here" opens. Use it for a new setting that a project or an agent can have its own of.

### Settings

`settings/` is the one Settings dialog. It has pages for you, then for a place: Global, a project or an agent, chosen with the switcher in the side navigation. `settings/categories.ts` decides where an item goes; an item of an unknown plugin lands in Other or Files and boards, never nowhere. The dialog keeps the host's address (`?modal=pi.chrome.me/…`), so reload, Back and existing links work. `SettingsLinks` opens the host's settings links in it, and `SettingsRedirect` does the same for an address or a command. Add a personal page with the host's `preferenceSection`, or a category in `categories.ts`.

Run `pnpm --filter @alivault/smith-next smoke:settings` after changing any of this. It opens every page on a desktop and at 390 and 320 pixels in a disposable workspace. `SMITH_TEST_ENGINE=webkit` runs it in WebKit.

## Implementation

`bin/smith.mjs` runs the pinned runtime's CLI. The server facet offers the Coding app as the home on a new installation. Smith replaces its rail and styles the session UI rather than duplicating session routing, split state or mobile navigation. Extensions contribute their tabs and commands in `plugins/smith/web.tsx`. Roam permits one contribution per registry per facet, so gather new panes and translation catalogs there. Worker tools live in `plugins/smith/worker.ts`.

**Settings** (the gear, or Ctrl+, on macOS and Alt+, elsewhere) has everything in one dialog. **Machines…** in the command menu opens its Machines page. **Smith keyboard shortcuts** (Cmd+/ or Ctrl+/) shows current bindings, including overrides.

Desktop shortcuts use Control on macOS and Alt elsewhere: S searches agents, J opens Terminals, Shift+F opens Files, Shift+G opens Changes, Shift+H opens History, Shift+A opens Agent. Alt+1…9 selects visible sidebar sessions. Native pane commands and the command menu are still available.

```sh
pnpm --filter @alivault/smith-next check
pnpm --filter @alivault/smith-next smoke
```

### Private runtime patches

`lib/runtime.mjs` checks the exact runtime version, stages a copy under `.smith-runtime` inside the data directory and links its resolved dependencies. No shared package files are edited. The cache key includes the installation, dependencies, patch sources and assets. Each expected upstream anchor must match exactly once. Run `restart`, not `apply`, after a patch change. A restart runs apart from the command that asked for it, so an agent can restart the server it runs in. `lib/good.mjs` keeps the version that last started in `.smith-good`, and a restart goes back to it when the new one does not start. `node --test test/restart.mjs` checks both. Stop and status do not require patching. Old copies can be removed when the server is stopped.

- `lib/ssh-patch.mjs` lets the SSH connector open an OpenSSH stdio pipe to a loopback port with the host’s existing trust settings. Remove when `MachineHost` can dial TCP. `preview/server.ts` supplies the native port carrier. `node --test test/ssh-preview.mjs` uses the real Browser, port controls and TCP listener with a local pipe instead of an SSH server.
- `lib/queue-patch.mjs` keeps a follow-up waiting while a steer goes in, so each follow-up gets a turn of its own (`followUpMode` in `context/worker.ts`). The code is Durable's, in the worker's bundle. Remove once Durable places follow-ups only when no steer waits. It also shows waiting messages in the order the agent takes them, steers first, and adds the grip that reorders them (`queue/`: `order.ts` has the rules, `worker.ts` checks that the caller sent the message). Remove that part once Roam orders them so and its messages take a plugin’s actions. `node --test test/composer.mjs` checks it.
- `lib/steps-patch.mjs` draws the agent's steps in the conversation, where Roam shows a line that opens a pane. Each step opens in place, and a finished turn's work folds into "Worked for 4m 3s" (`lib/transcript/`, files it adds beside Roam's; `appearance/steps.css`). What the work made for the reader stays in view below that line. The detail level **Every step** folds nothing. Thinking is one line, “Thinking” and how long it took: the worker keeps the times with each message (`thinkingTimes`). Text between tool calls that Claude sends as a thinking part (narration) reaches the page as text, as in Smith; the model still gets its own part back. Remove once a plugin can draw a run and group a turn's rows. `node --test test/steps.mjs`, `test/turns.test.mjs` and `test/narration.test.mjs` check it.
- `lib/search-patch.mjs` includes archived messages in both passes of search for the owner, subject to `ArchivedPlace`. Remove once Roam supports archived results.
- `lib/conversation-patch.mjs` stops waiting when a browser never answers a step back in the page's history. Everything after it waited too: a new tab could not be chosen, and the sidebar closed by itself. `node --test test/phone.mjs` checks it by touch.
- `lib/conversation-patch.mjs` lets the list of a long conversation draw a few steps a frame near its top. In WebKit it drew all of it in one commit and React gave up, which took the transcript away. `node --test test/jumps.mjs` checks it, with the four jumps beside a conversation (`appearance/navigation.tsx`, `seek.ts`).
- `lib/pictures-patch.mjs` shows attached images as pictures above the text, each with a button that removes it (`composer/pictures.tsx`), where Roam puts a chip with the file’s name into the text. The draft keeps their chips at its start and the editor gets the rest (`lib/transcript/smith-picture*`), so uploads, refused sends and stored drafts stay Roam’s. A sent or queued message shows them below its words, and Roam’s viewer opens them large. Other files, and images mentioned with `@`, stay chips. Remove once a plugin can draw a draft’s files. `node --test test/pictures.mjs` and `test/pictures.test.mjs` check it.
- `lib/phone-patch.mjs` keeps the Agent and Changes tabs beside Conversation on a phone, also before they are open, shows the project, branch and number of changed files below the name in a phone’s title (`appearance/title-details.tsx`), puts Copy below your own messages, says that a message goes to the queue while the agent works, and brings the conversation to its end after a send. The new agent button beside the phone’s title needs no patch (`appearance/phone-title.tsx`). Each part says when it can go. `node --test test/phone-parts.mjs` checks them by touch.
- `lib/conversation-patch.mjs` puts Follow-up, Steer and Stop beside the message while the agent works (`composer/running.tsx`), where Roam shows Stop or Send. Escape also stops with something written, and keeps it. Remove once the composer's send controls are a component that a plugin can replace. `node --test test/composer.mjs` checks it, with the names.
- `lib/conversation-patch.mjs` also gives the context meter two slots, for the compaction mark and its line.
- `lib/settings-patch.mjs` shares more of the page's Base UI with plugins (Dialog, Drawer, Select, Switch, Checkbox, Menu, AlertDialog), which upstream asks for as a base change rather than a bundled copy; lets a token draw the personal settings frame; and routes built-in controls and rows through Smith's. Remove each part once Roam offers it. It also groups the command menu and gives inherited settings one card.
- `lib/branding/patch.mjs` says "agent" where the host's English texts say "session". Ids, commands and tools keep their names.
- `lib/terminal-patch.mjs` adds an own-worker-only adapter to the native terminal supervisor for a precommitted job ID and fixed POSIX shell invocation. Remove once upstream supports adopting a named command with its normal lifecycle and permission checks.
- `lib/branding/patch.mjs` supplies identity before the plugin host exists: the browser shell, install manifest, icons, signed-out screen and native messages. Remove these edits when upstream exposes app identity and message customization.
- `lib/runtime.mjs` adds two private CLI commands, `smith-control` and `smith-import`, to the bundled CLI. The runtime still authenticates the local channel. The plugin validates the request and acts as the owner. Remove them when custom server commands have a public caller.
- The required plugin list in `lib/runtime.mjs` prevents normal startup without the Smith policy gates. Remove only when the runtime supports mandatory distribution plugins. `lib/push-worker.js` extends the existing service worker with notification display and click handling; remove when service worker contributions are public.
- The start composer patch in `lib/conversation-patch.mjs` supplies an optional plugin-controlled creation step for profile and worktree selection. Remove it once the native public start API offers a pre-handover make hook. The same module puts `usage/figures.tsx` in place of the host's three composer figures and `history/bar.tsx` above the Changes review and `edit/index.tsx` in the foot of the file view, which it also reads again once the file was written. It also shows the native provider prompt before a failed first send. Remove that condition once upstream offers proactive setup.
- `lib/conversation-patch.mjs` adds a committed-message action opening the plugin pane, and an optional expected-main check inside the existing authorized switch transaction. Remove these separately when upstream provides message actions and conditional switching. On upgrades check the `agent-thing.ts` forwarding path too. Never fall back to an unconditional switch.

The smoke test uses installed Chrome or `CHROMIUM_BIN`. It makes an isolated installation and Git repository, runs the real server and agent worker against a local scripted model, answers a question, verifies a local preview and Git history, edits a todo, verifies CLI worktrees and follow-ups, forks and restores a branch, reloads and switches to a phone viewport. On macOS/Linux it checks shell state across a real restart. `SMITH_TEST_KEPT=1` additionally restarts during a shared job and verifies exactly one launch. Set `SMITH_NEXT_SCREENSHOTS` to a directory to capture both layouts. No provider credentials are needed. Set `SMITH_TEST_CHROME=1` during the regular check to include additional multi-tab isolation and screenshot tests.

### Visual verification

Run `SMITH_NEXT_REVIEW=1 SMITH_NEXT_SCREENSHOTS=/tmp/smith-next-preview pnpm --filter @alivault/smith-next smoke` to exercise more screens and save PNGs. This includes phone touch emulation at 320 and 390 CSS pixels, compact desktop splits, sidebar keyboard focus, status filters, provider selection, attachments, both diff layouts, pane reordering and keyboard resizing, the Git bar with its commit, branch and force push dialogs (against a bare repository on the same disk), and populated Jobs, Timers and Branches views. Never use a real owner link or real provider account for these captures. The tests only open the provider list; no account is connected. Review temporary paths and other local details before sharing images outside the workspace.

For populated GitHub screens use `SMITH_NEXT_REVIEW=1 SMITH_NEXT_GITHUB_FIXTURE=1 SMITH_NEXT_SCREENSHOTS=/tmp/smith-next-github pnpm --filter @alivault/smith-next smoke`. This separate workspace-only run stops after GitHub, ignoring any packaged CLI override. `test/github-fixture.mjs` copies the launcher and plugin to a new temporary directory and replaces only the GitHub command runner there with simulated reads and writes. No remote, GitHub credentials or `gh` process are needed. It checks issue navigation, cancelling a draft discard, reviews, reviewers, labels, auto-merge, merged branch cleanup, changed-file selection and workflow steps. It does not verify real integration access or send any writes.

With a compatible local Playwright WebKit binary, `SMITH_TEST_ENGINE=webkit pnpm --filter @alivault/smith-next smoke` runs the browser path through phone navigation, including a real PTY reconnect on supported platforms. Chrome runs the remaining CLI/browser handoff scenarios. Keep Web Push permission at its fresh default: even looking up a subscription before permission can hang WebKit. The test counts permission requests and subscription reads when opening settings.

## Before switching production

- Advanced settings, some errors and technical references (such as `@Pi` and plugin identifiers) still refer to the runtime.
- The optional import copies projects and conversations, not credentials or the original database. Smith Next is not a drop-in `smith` control CLI. Kept terminals use the platform daemon bundled with pi-env. Existing Smith jobs and terminals do not transfer.
- The Browser pane can embed localhost and HTTPS sites that permit framing; its history covers explicit visits. It can use private Radius forwards and SSH forwards to the Smith computer, but not reverse SSH tunnels to another client. A separate local `browser` agent tool uses Chrome (or `CHROMIUM_BIN`) with a fresh temporary profile per conversation. It has web and local network access. The separate **Agent browser** pane can show a live viewport to a signed-in owner and supports temporary pointer control. The owner can give it cookies of chosen sites, or share one tab of their own Chrome through Smith's extension (**Settings → Browser**, including remote sharing from a paired owner sign-in). No uploads. Closing, worker exit or ten minutes of inactivity discards that profile.
- GitHub issue changes, discarding a file and force pushing require explicit confirmation. Review the target account and repository carefully. Issue text can briefly appear in local CLI arguments. The Git bar runs the person's own Git on the machine: their sign-in, signing and hooks apply, and nothing can prompt. It doesn't merge or rebase; do that in a terminal. Pull requests can be created, reviewed line by line, commented on, merged, closed and checked out, and failed runs started again, with the `gh` sign-in on the machine. A merge or review names the commit that was on screen. Reviewer requests, labels, auto-merge and deleting a merged branch on GitHub are available. Editing assignees and cleaning up local branches after a merge are not there. There is no unattended Linear integration.
- Native agent permissions, subagent tools and message behavior differ from Smith's sandboxed profiles, worktree management, message editing and branching. Do not rely on Smith's safety guarantees here.
- Distribution needs provider credential and license review, including any Google AI Ultra OAuth client. This package is private. Do not publish it as a release.
