# Parity with the web app

Each row is a feature of the Smith web app (`apps/smith/src`) and its state
in the iOS app.

- ✅ done: works on iOS and was tried in the simulator.
- 🟡 partly: works, with the gaps in the note.
- ⬜ not yet.
- ➖ not planned: the row says why.

## Connection

| Web feature                           | iOS | Note                                               |
| ------------------------------------- | --- | -------------------------------------------------- |
| Connect to a Smith server             | ✅  | Address in the keychain; health check and version. |
| Live updates (SSE)                    | ✅  | `expo/fetch` stream reader with back-off.          |
| Reconnect after sleep or network loss | ✅  | Streams connect again on foreground.               |

## Conversation

| Web feature                                    | iOS | Note                                                                                                                                                                                                                                  |
| ---------------------------------------------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Markdown (headings, lists, tables, links)      | ✅  | `marked` lexer, native Text.                                                                                                                                                                                                          |
| Code blocks with syntax highlighting           | ✅  | Server `/api/highlight`, Xcode-like colors, copy button.                                                                                                                                                                              |
| Thinking blocks                                | ✅  | Collapsed; tap to open. Show/hide setting per agent.                                                                                                                                                                                  |
| Tool calls with details                        | ✅  | Row per call; tap for arguments and output (last 400 lines).                                                                                                                                                                          |
| Tool renderers (mermaid, vega, show)           | ✅  | Mermaid blocks in answers are drawn (with a switch to the source). The show card (diagram, chart, sortable table, HTML, Markdown, image, diff) is for old conversations: the server no longer has the tool, so it was not tried live. |
| Images in messages, lightbox                   | ✅  | expo-image; full screen viewer with zoom and share.                                                                                                                                                                                   |
| Attach photos, camera, files                   | ✅  | Photos and camera as prompt images; files uploaded to `/api/upload`.                                                                                                                                                                  |
| Message queue: follow-up while working         | ✅  | Send queues; long-press Send for Steer.                                                                                                                                                                                               |
| Queue: steer, edit, remove, pause, resume      | ✅  | Pending list with a menu per message; Stop pauses the queue.                                                                                                                                                                          |
| Slash commands and skills                      | ✅  | Suggestions while typing `/`; built-in commands and `/skill:name`.                                                                                                                                                                    |
| Model picker                                   | ✅  | Native menu of available models.                                                                                                                                                                                                      |
| Thinking level picker                          | ✅  | Native menu.                                                                                                                                                                                                                          |
| Context usage                                  | ✅  | Percent chip; menu with tokens and Compact.                                                                                                                                                                                           |
| Compact                                        | ✅  | Menu, chip, and `/compact`.                                                                                                                                                                                                           |
| Fork from a message                            | ✅  | Sheet with the user messages; the new agent gets the message in its composer.                                                                                                                                                         |
| Clone                                          | ✅  |                                                                                                                                                                                                                                       |
| Conversation tree (navigate branches)          | ✅  | Sheet; jump puts the message back in the composer.                                                                                                                                                                                    |
| Tree labels                                    | ✅  | Touch and hold a message in the tree: Add, Change, or Remove Label.                                                                                                                                                                   |
| Edit and resend a message                      | ✅  | Long-press a user message, Edit (tree jump).                                                                                                                                                                                          |
| Copy message, select text                      | ✅  | Long-press menu; Select Text sheet.                                                                                                                                                                                                   |
| ask_user cards (choice, multi, confirm, form)  | ✅  | Inline card; answered cards show the answer.                                                                                                                                                                                          |
| Extension UI requests (confirm, select, input) | ✅  | Native alerts and action sheets.                                                                                                                                                                                                      |
| Notify toasts                                  | ✅  | Banner at the top.                                                                                                                                                                                                                    |
| Load earlier messages                          | ✅  | `/api/agent/history` when you scroll to the top.                                                                                                                                                                                      |
| Rename agent                                   | ✅  | Header menu and `/rename`.                                                                                                                                                                                                            |
| Archive agent                                  | ✅  | Header menu and `/archive`.                                                                                                                                                                                                           |
| Copy agent ID                                  | ✅  |                                                                                                                                                                                                                                       |
| Hide tool calls setting                        | ✅  | Settings, Conversation. Questions, handoffs, and open_file cards stay.                                                                                                                                                                |
| Offline prompt queue                           | ✅  | A prompt that cannot go out (phone or machine offline) waits above the composer; it goes out in order when the machine is online again. Copy, Remove.                                                                                 |
| Line comments on files                         | ✅  | See Workspace.                                                                                                                                                                                                                        |
| Dictation                                      | ✅  | The iOS keyboard dictation.                                                                                                                                                                                                           |
| Keyboard shortcuts                             | ➖  | iPhone has no hardware keyboard by default; iPad shortcuts can come with Phase 7.                                                                                                                                                     |
| Command palette                                | ➖  | A desktop pattern; search and menus cover it.                                                                                                                                                                                         |

## Agents

| Web feature                                             | iOS | Note                                                                                                                                   |
| ------------------------------------------------------- | --- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Agents by project                                       | ✅  | Web sidebar order and rules (`src/lib/agent-list.ts`).                                                                                 |
| Working, waiting, pending, done, live jobs              | ✅  | Row icons; counts in the project headings.                                                                                             |
| Views: by project, by state, split                      | ✅  | Header menu, View. "Projects and Agents" is the split view.                                                                            |
| State filter                                            | ✅  | Header menu, Show; a bar shows the active filter. One filter for the list, not per project.                                            |
| Pins with subagent trees                                | ✅  | Shared sidebar state, so pins are the same on all devices.                                                                             |
| Collapse projects and Pinned                            | ✅  | Shared sidebar state. State groups collapse on the device only (like the web).                                                         |
| "Show N more"                                           | ✅  | 5 rows, then 10 more; busy agents always show.                                                                                         |
| Subagents nested under parents                          | ✅  | And "Subagent of …" in the conversation header opens the parent.                                                                       |
| Rename, mark read or unread, move, copy ID              | ✅  | Touch and hold a row (native context menu).                                                                                            |
| Archive, archive and remove worktree                    | ✅  | Swipe or context menu; asks when working subagents would lose their reports.                                                           |
| Archived agents, restore                                | ✅  | Header menu, Archived Agents; swipe to restore, or restore and open, or read.                                                          |
| Search titles                                           | ✅  | Search bar.                                                                                                                            |
| Message search                                          | ✅  | Full-text search of all agents (`/api/machine/agent/search`), matches marked.                                                          |
| New agent with model, thinking, worktree                | ✅  | Draft on the server, like the web composer.                                                                                            |
| Add project (path completion, folder search)            | ✅  | Header menu, Add Project.                                                                                                              |
| Project menu: new agent, mark read, archive old, remove | ✅  | The "…" button of each project; Move Up and Move Down order the projects.                                                              |
| Drag to reorder projects and pins                       | ✅  | Reorder Projects… (list menu, project menu) and Reorder Pins… (Pinned menu) drag rows; Move Up and Move Down stay in the project menu. |
| Per-project state filters                               | 🟡  | One filter for the whole list.                                                                                                         |

## Agent panel

The panel is a screen: the checklist button in the conversation header (its
badge counts running jobs, working subagents, and pending timers), or
"Agent Panel" in the "…" menu.

| Web feature                         | iOS | Note                                                                                                                                                                   |
| ----------------------------------- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Todo list: show, progress           | ✅  | Status icons, notes, "N of M done".                                                                                                                                    |
| Todo list: add, edit, status, clear | ✅  | Tap moves an item on; touch and hold for every status, Edit, Remove. Add and Clear Done in the heading.                                                                |
| Jobs: list, status                  | ✅  | Running, waits for input, exit code, stopped, lost.                                                                                                                    |
| Jobs: live output                   | ✅  | xterm.js in a WebView on the job's terminal socket, with ANSI colors and replay after a reconnect.                                                                     |
| Jobs: input, stop                   | ✅  | Type into a running job (key bar with Esc, Tab, Ctrl, arrows, paste); Stop asks first.                                                                                 |
| Timers and watches                  | ✅  | Live countdown, repeat, runs; tap to cancel.                                                                                                                           |
| Subagents                           | ✅  | Working, waiting, needs input; open, or touch and hold to stop.                                                                                                        |
| Browser: live view                  | ✅  | JPEG frames; tap clicks, drag scrolls, pinch zooms; address bar, back, forward, reload, tabs, typing.                                                                  |
| Browser: handoff                    | ✅  | A banner in the browser and a card in the conversation, with Open Browser, Done, and I Can't.                                                                          |
| Browser: file chooser, drop files   | ✅  | When the page opens a file dialog, a banner picks from Photos, the camera, or Files and sends them, or cancels. Dropping files on a point of the page is desktop only. |
| Scratchpad                          | ✅  | List, read (in chunks, for large entries), copy, share, delete one, clear all.                                                                                         |
| Tool profile                        | ✅  | Native menu of the server's profiles.                                                                                                                                  |
| Instructions and system prompt      | ✅  | Instruction files (Markdown), prompt sections with token counts, and tool token counts.                                                                                |

## Workspace

Open from the Agent screen (Workspace section) or the conversation's "…"
menu.

| Web feature                                  | iOS | Note                                                                                                                                                                                                                                                               |
| -------------------------------------------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Terminal tabs (shells in the agent's folder) | ✅  | xterm.js; new, rename, close tabs; replay after a reconnect; key bar (Esc, Tab, Ctrl, arrows, ^C, paste).                                                                                                                                                          |
| Terminal font size, clear                    | ✅  | In the "…" menu; the size is kept per device.                                                                                                                                                                                                                      |
| Project files: browse, search                | ✅  | One folder per screen, folders first; search over all paths. Pull to refresh.                                                                                                                                                                                      |
| File viewer                                  | ✅  | Line numbers, syntax colors, wrap toggle, Markdown preview, images (pinch to zoom), copy, share. Reloads on change.                                                                                                                                                |
| File editor                                  | ✅  | Plain text editor; the save fails when the file changed on the Mac.                                                                                                                                                                                                |
| open_file                                    | ✅  | A card in the conversation and a banner when it comes in; opens at the lines, marked, with the note.                                                                                                                                                               |
| Line comments on files                       | ✅  | Touch and hold a line in a file (in an open_file range: the range) or a diff. The composer lists them; they go under the message in the web's format.                                                                                                              |
| Git status, changes, diff                    | ✅  | Staged and not staged, status badges, unified diff with line numbers. Live updates from `git_changed`.                                                                                                                                                             |
| Stage, unstage, discard                      | ✅  | One file (touch and hold, or the diff's menu) or all.                                                                                                                                                                                                              |
| Commit, commit and push                      | ✅  | Message, AI message (sparkles), include unstaged changes.                                                                                                                                                                                                          |
| Push, pull                                   | ✅  | In the "…" menu; shows git's output.                                                                                                                                                                                                                               |
| Branches: switch, create, check out remote   | ✅  | Search; a remote branch makes a tracking branch.                                                                                                                                                                                                                   |
| Commits: list, files, diff                   | ✅  | "Show More" loads 30 more.                                                                                                                                                                                                                                         |
| Commit actions                               | 🟡  | Copy hash, revert, cherry-pick, tag, reset. Not squash, drop, or rebase.                                                                                                                                                                                           |
| Commit search                                | ✅  | Changes, Commits, Search: by message, code, author, or file.                                                                                                                                                                                                       |
| GitHub pull requests: list, filter, search   | ✅  | Open, mine, review requested.                                                                                                                                                                                                                                      |
| Pull request detail                          | ✅  | State, branches, description, checks, files and diffs, reviews and comments.                                                                                                                                                                                       |
| Pull request actions                         | 🟡  | Comment, review, merge, draft or ready, close or reopen, rerun failed checks. Not tried on a live repository.                                                                                                                                                      |
| Create a pull request, threads, checkout     | ✅  | Create (base, title and text from the commits, Draft) from Changes or the PR list; review threads with Reply and Resolve; Check Out (switch the project, or a new worktree and agent). Tried against a fake GitHub (`scripts/fake-gh.mjs`), not a live repository. |
| GitHub issues                                | 🟡  | List, filter, search, detail, comment, close or reopen, new issue (title only). Writes not tried live; no labels.                                                                                                                                                  |
| GitHub Actions runs                          | ✅  | Runs, jobs and steps, job log, rerun, cancel.                                                                                                                                                                                                                      |

## Machines and server

The app connects to one Smith, the hub. The hub shows its other machines
(over SSH) and passes their API on (`/m/<id>/api/...`), so every screen
works on a remote machine too.

| Web feature                                | iOS | Note                                                                                                                                                                                          |
| ------------------------------------------ | --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Machines list: state, version, agents      | ✅  | Live from `/api/machines/events`. Waiting and working counts.                                                                                                                                 |
| Switch the shown machine                   | ✅  | The machine menu at the top left of the agents, or Show Agents. The title is the machine's name.                                                                                              |
| Agents of all machines at once (sidebar)   | 🟡  | The web shows all machines in one sidebar; the app shows one machine at a time, with counts of the others in the menu.                                                                        |
| Offline, connecting, attention banner      | ✅  | On the agents and the conversation: the problem, the next try, Try Now. The hub answers from its offline cache.                                                                               |
| Machine removed                            | ✅  | Banner with Open This Computer.                                                                                                                                                               |
| Reconnect, rename, enable, disable, remove | ✅  | Touch and hold a machine, or its detail screen.                                                                                                                                               |
| Problem detail and the command to fix it   | ✅  | Copy `smith machine reconnect` or `update`; Approve the Connection for a Tailscale check.                                                                                                     |
| Update a machine to the hub's version, all | ✅  | Update, Update All, with the update steps. Not tried on a live remote machine.                                                                                                                |
| Add a machine                              | ✅  | As on the web: the `smith machine add` command to copy (SSH needs a terminal on the hub).                                                                                                     |
| Hide and order machines in the sidebar     | ✅  | Machines: Reorder (drag) and Hide in Menu; the machine menu follows the order and has Show Hidden Machine. Kept per device, as the web keeps them per browser. The shown machine never hides. |
| Server version, newer build on disk        | ✅  | The Server section of a machine, with release notes.                                                                                                                                          |
| Restart the server                         | ✅  | Waits for the new process and tells the version.                                                                                                                                              |
| Check for updates, install, channel, auto  | ✅  | Install with npm then restart; or the command to copy when Smith cannot update itself.                                                                                                        |
| Hub address                                | ✅  | Server Address in the machine menu.                                                                                                                                                           |

## Settings and platform

| Web feature                                   | iOS | Note                                                                                                                                       |
| --------------------------------------------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Theme                                         | ✅  | Automatic, Light, Dark. The web's color themes are not on iOS: the app uses the system colors.                                             |
| Conversation display: tool calls, auto-scroll | ✅  | Hide Tool Calls, Follow New Messages. Hide thinking is in the conversation menu (a server setting, as on the web).                         |
| Center messages at 80ch                       | ➖  | A phone is narrower than 80ch. On iPad the detail column has a readable width.                                                             |
| Sidebar: view, previews                       | ✅  | Also in the list's menu.                                                                                                                   |
| Pi performance: transport, cache retention    | ✅  |                                                                                                                                            |
| Agent settings: notifications, ntfy, links    | ✅  | Notify on turn end and question, ntfy topic, Smith address, push browsers (remove), test notification.                                     |
| Agent settings: context and subagents         | ✅  | Compact at, subagents at the same time, depth, worktree files.                                                                             |
| Agent settings: tools                         | ✅  | Large tool output, browser without a window, job memory limits.                                                                            |
| Tool profiles                                 | 🟡  | Read only: what each profile has. Edit them in the web app.                                                                                |
| MCP servers                                   | ✅  | State, sign in (opens the page), sign out, reconnect, reload mcp.json.                                                                     |
| Providers: login, API keys, logout            | ✅  | The OAuth steps come as dialogs. API keys: saved with a secure prompt. A live login was not tried (it needs a real account).               |
| Resources                                     | ✅  | Machine and server memory, terminals, jobs (tap opens the agent), the browser. Every 5 s.                                                  |
| Browser cookie import                         | ➖  | It reads a desktop browser's cookies; there is no desktop browser on iOS.                                                                  |
| Notifications                                 | ✅  | Local: an agent finishes, an agent asks; for all machines; a tap opens the agent; the app badge counts the questions. See note.            |
| Desktop notifications when closed, sound      | 🟡  | iOS stops the app's connections in the background. Smith's ntfy topic and the ntfy app give notifications when the app is closed. No APNs. |
| Haptics                                       | ✅  | On actions, with a switch in Settings.                                                                                                     |
| iPad split view                               | ✅  | Native split view (UISplitViewController): agents in the sidebar, screens in the detail column, the open agent marked.                     |
| VoiceOver                                     | 🟡  | Rows, switches, and buttons have labels; decorative icons are hidden where found. Not checked screen by screen.                            |
| Keyboard shortcuts                            | ⬜  | The web's shortcuts (new agent, switch agents, panes) are not on iPad yet.                                                                 |
