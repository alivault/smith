# Agent Instructions

This file has only what the code cannot tell you: decisions of the user, and traps. Do not describe here how a feature works. Add a line only for a decision that someone would undo, or a trap that cost time. Keep the file below 15 KB.

**No comments in code, ever (user).** The code explains itself: clear names, small functions, exact types, and a test for behavior that surprises. Only directives that a tool reads (`oxlint-disable`, `@ts-expect-error`, `@vitest-environment`) and the license header of `tab-session.ts` stay. The comments of before December 30 are in the Git history: when code looks odd, look there before you "clean it up".

## Layout

- pnpm monorepo. `apps/smith`: web client in `src`, server in `server` (`@smith/server`). `apps/website`: static site for smith.aliabbas.net, no build step; deploy with `pnpm website:deploy`. `worker.js` answers range requests for videos, because Safari needs them. The headline and subtitle do not mention Pi (user).
- Most of the web is in `apps/smith/src/features/smith`; paths below start there. A `*-model.ts` or `*-state.ts` file is the pure part or the store of the view with the same name.
- Screenshots and the video: `pnpm media`, look at them, `pnpm media --install-only`, then `pnpm og-image`. The README uses the website's screenshots by URL: deploy the website first. The tour in `scripts/media/tour` runs in slow motion, and Chrome records in full resolution only with `--force-device-scale-factor`.

## Rules for the whole web client

- Each request and each machine storage key names its machine: `useMachineId()`, `buildRequestUrl({ machineId, ... })`, or `hubUrl` for hub data. A server feature that the web asks for with `useMachineFeature` must be in `server/src/core/server-features.ts` or in a plugin.
- The route keeps one shell per opened machine. State of the window (left sidebar, theme, dialogs about machines, inbox) has one copy, outside the shells. The URL (`machine`, `agent`) is the source of what shows.
- Import `toast` from `@/lib/smith/toast`, not from `sonner`.
- React Compiler is on: read module stores with `useSyncExternalStore`.

## Look and feel (user)

- Show only what is needed: one line for each item, facts in the open row, no repeated text, no fact or button on a row of its own.
- No full pages over the shells: the inbox and the machines are palettes. A palette stays simple: no buttons, menus or facts in its lines, and an action that is not possible is not there.
- Nothing covers the content of a page, such as a loader: put it in the toolbar.
- Under the pointer use `hover:bg-hover`, not `hover:bg-muted`, which does not show on popovers in dark themes.
- The gap around a dot, count or spinner on an icon is a hole in the icon (`cutout`), not a ring.
- A line that divides areas is half a pixel: `border-t` and the like are so by themselves; a box that is a line uses `h-(--line-width)`. A border around a box stays 1 px.
- On the phone each `Dialog` is a drawer; only confirmations, the image lightbox and the terminal status keep `drawer={false}`. A swipe never discards typed text. Do not animate a drawer when the keyboard moves it: Base UI measures it to keep the field visible.
- A dialog must not jump. Give a `Dialog` that loads its content `loading`. Lists of commands (`CommandDialog`) all hang from the same top.
- Tooltips are ours, never the system `title`: dark on a light page, a brighter popover on a dark page.
- `--primary` is a fill below white text; `text-primary` is the accent as text. Continue a fill with `fill-primary`. `--success` stays a clear green in each theme, and questions stay amber.
- Themes are a short list; do not add all themes of Shiki again. The user's own themes are JSON files on the hub, not plugins; agents make them but never choose one. A new color needs a name in `THEME_COLOR_NAMES` and a value in `completeThemeColors`.
- Use `transition`, not `transition-all`: `all` animates `visibility` too.
- Lists that a drag reorders use `useDragSensors`: a finger must rest first, else it scrolls.

## Sidebar

- A flat list of agents: Pinned, Recent, "Show older". No projects, no machines, no tree. Projects are managed in the picker of the New agent page.
- Recent goes by the user's last message, so a working agent does not move.
- A subagent has no row; the row of its parent counts it. A spinner means that an agent at any level works; the clock means that only a job, a timer or a watch runs.
- Archive buttons show under the pointer on the second line, only for finished agents, so the time stays.
- Pins of all machines have one order, on the hub. The server still keeps the project order for the iPhone app.
- The inbox is for quick checks with the keyboard. It leaves out the agent on the screen.

## Panes and tabs

- `right-sidebar-layout.ts` is the pure model, and its store is the only owner. The conversation is a tab that never closes, exactly one.
- Do not mount the conversation or a tool body at another place in the React tree, and do not sort the list of bodies: a moved node loads its iframe again and loses its terminal. Only rectangles change.
- A drag must not render the conversation or a tool body.
- Only opening and closing a file or the Browser changes the width of a pane. Other changes of tabs never do.
- The New agent page starts with the tools hidden, and its agent keeps them so until the user opens them.
- The layout changes at once; the 300 ms motion only adds the distance to the edges. Place each part by its edges, because an additive `width` cannot go below 0.
- Do not add cases for one plugin to the layout or the sidebar: extend `plugins/contract.ts`.
- Shortcuts for tabs act on the pane used last. ⌃W never closes the conversation; in a terminal it deletes a word.
- Only a request of the user gives a terminal the focus.
- The phone has no panes and its own state. The conversation icon stays at the left of its tab row.
- An agent changes the user's tabs (tool `tabs`) only when the user asks.

## Header and buttons

- The agent header has the title, and below it only where the work is: another machine, the folder or branch, commits to push or pull, the pull request. No changed files, no hub name, no worktree icon.
- Subagents, what the agent waits on, and the way back to a question are buttons above the composer, not in the header.

## Conversation

- The texts of the agent always show in full. The tool calls between two texts are one row; when the turn ends, all folds into "Worked for …". Exactly one spinner shows, without the time of the turn.
- Tool rows are not indented, only the lines in an open row. Times are at the far right, also in notices.
- The header of an open row sticks to the top. So nothing between a row and the scroller may have `overflow: hidden` (use `clip`), and a jump leaves room for the headers.
- The messages never go below the jump buttons on the desktop. On the phone they can.
- A sent message goes to the top only when less than half of the view is free below it. It glides with a `transform` on the children of the row; never animate the scroll position or the row, because the scroller measures the rows.
- Call `stopScrollMomentum` before you move the conversation for a button or a key.
- WebKit styles all loaded rows again for small changes. So old messages leave the page at the end of a conversation: keep `UNLOAD_KEEP_ITEMS` larger than the server's `INITIAL_HISTORY_ITEMS`. A hidden conversation has `clientHeight` 0: check it before you load by scroll position.
- `patches/@shadcn__react@*.patch` has the tail of the queue, the spacer that shrinks, and the memory of seen rows. Keep them when you update the package.
- A plain click on a dev server, pull request or issue of the project stays in Smith; a click with a modifier goes to the browser.

## Composer and queue

- The queue is inline at the end of the conversation, a 1 px line with a centered bold title for each lane.
- A queued message answers a question only when the user says so (Answer, or Enter in the empty composer), never by itself: it can be older than the question.
- Nothing starts a held queue but its save or cancel. Messages of agents, GitHub and the CLI never start a held or paused queue; the next message of the user starts a paused one.
- `parseComposerPromptMessage` reads line comments back from the text: change it together with `buildComposerPromptMessage`, and keep it able to read old messages. Shorten file names, never line numbers.
- Model and effort are one button and one panel. What is below the list keeps its height and the recent models keep their order while it is open, else the slider moves below the pointer.
- The default model is Pi's own setting (`<agent dir>/settings.json`).

## Tabs of plugins

- **Changes, History:** two separate tabs. The number of commits to pull or push is only in the button that moves them. The branch list is for review only.
- **Diffs:** draw a diff only near the view, inside `DiffWorkers`, with the same `fileDiff` object on each render. Do not use `useIsFetching`.
- **GitHub:** short, in the order of GitHub; all that an agent can do is in one Agent menu. Only the newest run of a check counts, else a cancelled run wakes the agent.
- **Images:** one turn at a time, named by day and time, without file names. The list comes from the index, never from loaded transcripts. In WebKit, keep the images out of the flow and do not add a sibling of the grid.
- **Images in the transcript** are what the model got; the original is a separate file. Do not make the transcript larger.
- **Context:** the only place for the instructions. Its bars count to where the agent compacts; only the chart shows the full window, with that level as a line. No price: most users have a subscription.
- **Timers:** one line each, without the exit code or the number of checks.
- **Plugins of the user:** only the user turns one on. The page has no network and its own origin: never add `allow-same-origin`, and keep the policy in the header, because a page can open outside its frame. An unchanged page must not load again: typed text is lost.

## Notices

- While the user is at the computer (10 minutes from the last input), the hub sends no push and the page tells the user itself. Both use the same `tag`, so they never show twice.
- A question that was there when the page opened is not news.
- A subagent never notifies: no toast, no desktop notice, no push, no sound, also not for a question or an error. Its parent gets the report and asks the user itself. The inbox still lists its open question.

## Traps of the browsers

- **WebKit styles too much again** when: a style sheet comes before others or has `@keyframes` (`codemirror-styles.ts`), a custom property changes on a wrapper of the page, a sibling of the conversation or of a grid of images comes or goes, or rows leave the page one by one (`cutConversation` hides them first).
- **WebKit moves the reader** when content has no height for a moment, and loses its scroll anchor after a `visibility` change (`near-view.tsx`, `conversation-read-position.tsx`).
- **A pointer that rests** gets move events when the page changes below it. They must not take the highlight from the keyboard (`command.tsx`).
- **Safari:** open a tab before the first `await`. It has no `requestIdleCallback` (use `when-idle.ts`). It starts audio only in a gesture. In an SVG image it takes the color scheme of the system. It stops a touch scroll only when a listener was there before. It shows cut text as a system tooltip.
- **iOS:** the status bar needs a new `theme-color` tag, not a new value. The keyboard lies over the page and does not make it smaller.
- **Chrome:** a new `AudioContext` blocks the page for 200 ms. A tab without `opener` does not navigate. A request to 127.0.0.1 can show a prompt. A container query can keep a container at height 0 after a hidden shell shows again.
- **Event stream:** never let the browser reconnect by itself: it uses the first URL, so the server selects the old agent.
- **A hidden `Activity`** renders but runs no effects: take requests only in effects.

## Server

- Names in storage never change: keys in `storage.ts`, `sidebar.json`, the viewers file, inputs of tasks, the `session:` prefix, plugin tab IDs, and kinds of documents.
- A listener, a timer or a socket that only watches must not keep the process alive or stop the others.
- A stale `api.sock` can stay after its SSH master died: `ssh.ts` must not trust it.
- Terminals and jobs must not get `SMITH_SUPERVISED`: they have no launcher.
- A page script in the agent's browser can hang: each wait on it needs a limit and stops with `signal`.
- The clients must accept values of `kind` and `cause` that they do not know.
- Keep the CLI modules (`control/cli.ts`, `control/project-cli.ts`, `control/agent-route.ts`, `machines/cli.ts`) free of static imports of server code, so commands start in about 75 ms.
- Ports: 3141 server, 3142 Vite, 3149 `smith forward`, 3150 reserved, 3151 Linear webhook. Tailscale Funnel makes only the webhook public.
- `linear.json` on the hub has the tokens; the web never gets them.
- `question-images.ts` copies the images of a question when the agent asks, because the user can answer after the files changed.
- Lists of agents go to the web as changes since a cursor (`list-changes.ts` on both sides). A new field in `summary()` or `list()` that is not in the meta must also be in `#summaryParts`, else its change never arrives.
- Old addresses of the API must keep working.

## Tooling

- Vite+ (`vp`), not Prettier or ESLint. Run it from `apps/smith`:
  - `pnpm exec vp fmt <files>`: only the files you changed. For files outside `apps/smith`, run `pnpm exec vp fmt -c apps/smith/vite.config.ts <files>` from the root.
  - `pnpm exec vp lint <files>`: also reports type errors of the web.
  - `pnpm exec vp test run <file>`: web tests, `src/**/*.test.ts`, import from `vite-plus/test`.
- `pnpm check:web` (about 4 s) for a change only in `apps/smith/src`. `pnpm check` for the server, shared code, dependencies or the extension, and before a release.
- After a change of the web, run `pnpm build:web` from `apps/smith` in the main checkout: it updates port 3141, and open pages find the new build.
- After a change of the server, run `pnpm build`, then `pnpm start restart` from the root.
- With `pnpm dev`, each rebuild of the server restarts it and stops your turn: group these edits.
- To measure half pixels in Chrome, start it with `--force-device-scale-factor=2`.

## Releases

When the user says "release a new patch, minor or major version":

1. The working tree must be clean. Ask about changes that are not committed.
2. Run `pnpm release <patch|minor|major|version>` from the root. It checks, sets the version, builds, commits, tags and pushes. `--no-push` stops before the push.
3. The tag starts `release.yml`, which publishes to npm and makes the GitHub release. Watch it: `gh run watch $(gh run list -w release.yml -L 1 --json databaseId -q '.[0].databaseId')`.
4. Report the result. After a failure, fix the cause and run `gh run rerun --failed <id>`; done steps are skipped.
