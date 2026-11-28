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

| Web feature                                    | iOS | Note                                                                              |
| ---------------------------------------------- | --- | --------------------------------------------------------------------------------- |
| Markdown (headings, lists, tables, links)      | ✅  | `marked` lexer, native Text.                                                      |
| Code blocks with syntax highlighting           | ✅  | Server `/api/highlight`, Xcode-like colors, copy button.                          |
| Thinking blocks                                | ✅  | Collapsed; tap to open. Show/hide setting per agent.                              |
| Tool calls with details                        | ✅  | Row per call; tap for arguments and output (last 400 lines).                      |
| Tool renderers (mermaid, vega, show)           | ⬜  |                                                                                   |
| Images in messages, lightbox                   | ✅  | expo-image; full screen viewer with zoom and share.                               |
| Attach photos, camera, files                   | ✅  | Photos and camera as prompt images; files uploaded to `/api/upload`.              |
| Message queue: follow-up while working         | ✅  | Send queues; long-press Send for Steer.                                           |
| Queue: steer, edit, remove, pause, resume      | ✅  | Pending list with a menu per message; Stop pauses the queue.                      |
| Slash commands and skills                      | ✅  | Suggestions while typing `/`; built-in commands and `/skill:name`.                |
| Model picker                                   | ✅  | Native menu of available models.                                                  |
| Thinking level picker                          | ✅  | Native menu.                                                                      |
| Context usage                                  | ✅  | Percent chip; menu with tokens and Compact.                                       |
| Compact                                        | ✅  | Menu, chip, and `/compact`.                                                       |
| Fork from a message                            | ✅  | Sheet with the user messages; the new agent gets the message in its composer.     |
| Clone                                          | ✅  |                                                                                   |
| Conversation tree (navigate branches)          | ✅  | Sheet; jump puts the message back in the composer.                                |
| Tree labels                                    | ⬜  |                                                                                   |
| Edit and resend a message                      | ✅  | Long-press a user message, Edit (tree jump).                                      |
| Copy message, select text                      | ✅  | Long-press menu; Select Text sheet.                                               |
| ask_user cards (choice, multi, confirm, form)  | ✅  | Inline card; answered cards show the answer.                                      |
| Extension UI requests (confirm, select, input) | ✅  | Native alerts and action sheets.                                                  |
| Notify toasts                                  | ✅  | Banner at the top.                                                                |
| Load earlier messages                          | ✅  | `/api/agent/history` when you scroll to the top.                                  |
| Rename agent                                   | ✅  | Header menu and `/rename`.                                                        |
| Archive agent                                  | ✅  | Header menu and `/archive`.                                                       |
| Copy agent ID                                  | ✅  |                                                                                   |
| Hide tool calls setting                        | ⬜  | Phase 7.                                                                          |
| Offline prompt queue                           | ⬜  | Phase 6.                                                                          |
| Line comments on files                         | ⬜  | Phase 5.                                                                          |
| Dictation                                      | ✅  | The iOS keyboard dictation.                                                       |
| Keyboard shortcuts                             | ➖  | iPhone has no hardware keyboard by default; iPad shortcuts can come with Phase 7. |
| Command palette                                | ➖  | A desktop pattern; search and menus cover it.                                     |

## Agents

| Web feature                          | iOS | Note                           |
| ------------------------------------ | --- | ------------------------------ |
| Agents by project                    | ✅  | Web sidebar order.             |
| Working, waiting, unread states      | ✅  | Row badges.                    |
| Search by title                      | ✅  |                                |
| New agent in a project               | ✅  | Project picker or folder path. |
| Views: by state, split               | ⬜  | Phase 3.                       |
| Pins                                 | ⬜  | Phase 3.                       |
| Rename, archive from the list        | ⬜  | Phase 3.                       |
| Archived agents, restore             | ⬜  | Phase 3.                       |
| Subagents and lineage                | ⬜  | Phase 3.                       |
| Message search                       | ⬜  | Phase 3.                       |
| New agent with a worktree            | ⬜  | Phase 3.                       |
| Add project                          | ⬜  | Phase 3.                       |
| Project state filters, "Show N more" | ⬜  | Phase 3.                       |

## Agent panel

| Web feature              | iOS | Note     |
| ------------------------ | --- | -------- |
| Todo list                | ⬜  | Phase 4. |
| Jobs with live output    | ⬜  | Phase 4. |
| Timers and watches       | ⬜  | Phase 4. |
| Subagents                | ⬜  | Phase 4. |
| Browser handoffs         | ⬜  | Phase 4. |
| Instructions and profile | ⬜  | Phase 4. |
| Scratch                  | ⬜  | Phase 4. |

## Workspace

| Web feature           | iOS | Note     |
| --------------------- | --- | -------- |
| Terminals             | ⬜  | Phase 5. |
| Project files         | ⬜  | Phase 5. |
| Git changes and diff  | ⬜  | Phase 5. |
| Git commit, branch    | ⬜  | Phase 5. |
| open_file             | ⬜  | Phase 5. |
| GitHub PRs and issues | ⬜  | Phase 5. |

## Machines and server

| Web feature              | iOS | Note     |
| ------------------------ | --- | -------- |
| More than one machine    | ⬜  | Phase 6. |
| Offline states           | ⬜  | Phase 6. |
| Version, update, restart | ⬜  | Phase 6. |

## Settings and platform

| Web feature     | iOS | Note     |
| --------------- | --- | -------- |
| Settings pages  | ⬜  | Phase 7. |
| Notifications   | ⬜  | Phase 7. |
| Haptics         | ⬜  | Phase 7. |
| iPad split view | ⬜  | Phase 7. |
