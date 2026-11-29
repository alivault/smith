# Smith for iOS

A native iOS app for [Smith](../smith), built with Expo (React Native) and
Expo Router. It connects to the Smith server on your Mac and talks to the
same HTTP API and event stream as the web app.

| Agents                                                     | Conversation                                                      | Question                                                      |
| ---------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------- |
| ![Agents](docs/screenshots/agents-dark.png)                | ![Conversation](docs/screenshots/conversation-dark.png)           | ![Question](docs/screenshots/question-form-dark.png)          |
| **Agent panel**                                            | **Job output**                                                    | **Browser handoff**                                           |
| ![Agent panel](docs/screenshots/agent-panel-dark.png)      | ![Job output](docs/screenshots/job-output-dark.png)               | ![Browser handoff](docs/screenshots/browser-handoff-dark.png) |
| **Terminal**                                               | **File viewer**                                                   | **Changes**                                                   |
| ![Terminal](docs/screenshots/terminal-dark.png)            | ![File viewer](docs/screenshots/file-viewer-dark.png)             | ![Changes](docs/screenshots/changes-dark.png)                 |
| **Machines**                                               | **Offline machine**                                               | **Server**                                                    |
| ![Machines](docs/screenshots/machines-dark.png)            | ![Offline machine](docs/screenshots/machine-offline-dark.png)     | ![Server](docs/screenshots/server-dark.png)                   |
| **Settings**                                               | **iPad**                                                          | **iPad, light**                                               |
| ![Settings](docs/screenshots/settings-dark.png)            | ![iPad](docs/screenshots/ipad-dark.png)                           | ![iPad, light](docs/screenshots/ipad-light.png)               |
| **Line comments**                                          | **Waiting for the machine**                                       | **Mermaid diagram**                                           |
| ![Line comments](docs/screenshots/line-comments-light.png) | ![Offline queue](docs/screenshots/offline-queue-light.png)        | ![Mermaid](docs/screenshots/mermaid-dark.png)                 |
| **Commit search**                                          | **Create pull request**                                           | **Review threads**                                            |
| ![Commit search](docs/screenshots/commit-search-light.png) | ![Create pull request](docs/screenshots/create-pr-light.png)      | ![Review threads](docs/screenshots/pr-threads-light.png)      |
| **Reorder**                                                | **Browser file chooser**                                          | **iPad menu bar**                                             |
| ![Reorder](docs/screenshots/reorder-light.png)             | ![Browser file chooser](docs/screenshots/browser-files-light.png) | ![iPad menu bar](docs/screenshots/ipad-menu-bar-dark.png)     |
| **Commands (⌘K)**                                          |                                                                   |                                                               |
| ![Commands](docs/screenshots/ipad-commands-dark.png)       |                                                                   |                                                               |

More screenshots are in [docs/screenshots](docs/screenshots). The state of
each web feature on iOS is in [PARITY.md](PARITY.md).

## What it does

- **Server**: enter the address of your Smith (for example
  `https://your-mac.tailnet.ts.net`). The app checks
  `/api/system/health`, shows the Smith version, and saves the address in
  the keychain (`expo-secure-store`).
- **Agents**: the agents of each project, in the order and with the rules
  of the web sidebar: pinned agents first, subagents under their parents,
  and the state of each agent (working, waiting for you, pending, done,
  live job). The "…" menu picks the view (by project, by state, or
  projects and agents), a state filter, and previews, and opens message
  search, Add Project, and the archived agents. Swipe a row to pin,
  archive, or mark it read; touch and hold it to rename, move, or copy its
  ID. Each project has a menu (new agent, mark all read, archive old
  agents, order, remove). Pins, collapsed projects, and the project list
  are shared with the web through the server.
- **Conversation**: the messages as Markdown (tables, lists, links) and
  code blocks with syntax highlighting and a copy button. Tool calls are
  one-line rows (tap for the arguments and output), thinking is collapsed
  (tap to open), and images open full screen. The answer streams live, and
  the list follows it while you are at the end. Scroll to the top for
  earlier messages.
- **Composer**: attach photos, a camera photo, or files (the "+" menu).
  Type `/` for commands and skills. The chips above the field pick the
  model and the thinking level, and show the context use (tap to compact).
  While the agent works, Send queues a follow-up (touch and hold Send to
  steer), and Stop stops the turn and pauses the queue. Queued messages
  show above the composer, with Edit, Steer, and Remove, and Resume.
- **Agent actions** (the "…" menu): rename, compact, fork from a message,
  clone, the conversation tree (jump to an earlier point), show or hide
  thinking, copy the agent ID, and archive. Touch and hold a message to
  copy it, select its text, edit and resend it, or fork from it.
- **Questions**: `ask_user` questions (choices, several choices, yes or
  no, text, and forms) are cards in the conversation. Other agent requests
  (confirm, select, input, notices) are native alerts and banners.
- **Agent panel** (the checklist button in the conversation header; its
  badge counts what runs): the plan (add, edit, and move items on), the
  background jobs with their live output in a terminal (type into a job,
  stop it), timers and watches (cancel), subagents (open, stop), the
  scratchpad, the tool profile, the instruction files, and the system
  prompt with token counts.
- **Agent browser**: the agent's browser live. Tap to click, drag to
  scroll, pinch to zoom, type with the keyboard button, and go to an
  address. When the agent hands off (to log in, for example), the
  conversation shows a card: open the browser, then tap Done or I Can't.
- **Workspace** (the Agent screen, or "…" in the conversation):
  - **Terminal**: shells in the agent's folder, in tabs, with a key bar for
    Esc, Tab, Ctrl, and the arrows.
  - **Files**: browse and search the project, read a file with syntax
    colors, or edit and save it. The agent's `open_file` shows a card and
    a banner, and opens the file at the marked lines.
  - **Changes**: the git status, diffs, stage and discard, commit (with an
    AI message), push, pull, branches, and the commits.
  - **GitHub**: pull requests (checks, files, reviews, merge), issues, and
    Actions runs with their logs.
- **Machines**: the hub's other computers. Switch the shown machine from
  the menu at the top left; all screens then work on it. See the state
  and the problem of each, reconnect, rename, disable, remove, or update
  it. A banner tells when the shown machine is offline.
- **Server**: the version of a machine's Smith, restart, and updates.
- **Settings**: this device (appearance, haptics, notifications, tool
  calls, list view) and the shown machine's Smith (notifications and ntfy,
  context and subagents, tools, profiles, MCP servers, providers,
  resources, Pi performance).
- **Notifications**: when an agent finishes or asks you, on any machine.
  A tap opens the agent; the app badge counts the agents that wait for you.
- **iPad**: a split view, with the agents in the sidebar.
- **New agent**: pick a project (or type a folder path on your Mac), the
  model and thinking level, and optionally a new git worktree, then send
  the first prompt.

## Run it in the simulator

You need Xcode (26.2 or later) with an iOS simulator, CocoaPods, and pnpm.

```sh
pnpm install                      # from the repo root
cd apps/ios
pnpm ios                          # expo run:ios: builds, installs, and starts Metro
```

`pnpm ios` builds a development build with Xcode and opens it in the booted
simulator (pass `--device "iPhone 16 Pro"` to pick one). After the first
build, `pnpm start` is enough for JavaScript changes.

### A Smith to test with

Use your own Smith with a fake model, not your real one:

```sh
pnpm --filter @smith/server build # one time, from the repo root
node apps/ios/scripts/fake-smith.mjs --port 3197
```

It starts a fake OpenAI-compatible model and a Smith on
`http://127.0.0.1:3197` with temporary data and Pi folders, and makes a few
agents in two demo projects. In the app, enter `http://127.0.0.1:3197`.
A prompt with "slow" streams slowly (to try Stop and the queue), and a
prompt with "think" streams a thinking block first. A prompt with "ask"
makes the model ask a question first: add "multi", "confirm", "text", or
"form" for the other kinds. `call <tool> {json}` makes the model call a
tool (several with `;;`), for example
`call spawn_subagent {"goal":"Check the tests slowly"}` or
`call job_start {"command":"npm run dev","name":"dev server"}`.

## Run it on an iPhone

1. Open the generated project: `npx expo prebuild -p ios`, then
   `open ios/Smith.xcworkspace`.
2. In Xcode, pick your team under Signing & Capabilities (and change the
   bundle ID `net.aliabbas.smith` if it is taken), then pick your iPhone
   and Run. Or run `pnpm ios --device` and choose the phone.
3. The phone must reach your Mac. With Tailscale on both, expose Smith with
   `tailscale serve --bg 3141` on the Mac and enter
   `https://<mac>.<tailnet>.ts.net` in the app.

A development build loads its JavaScript from Metro on your Mac. For a
build without Metro, use a Release configuration in Xcode or
`npx expo run:ios --configuration Release`.

## Checks

```sh
pnpm typecheck                    # tsc --noEmit
pnpm export                       # expo export --platform ios (bundles the app)
```

Both first run `scripts/build-terminal-html.mjs` (also the `postinstall`
script). It writes `src/terminal/terminal-html.generated.ts`: the terminal
page with xterm.js inlined. The file is not in git.

The root `pnpm check` does not include this app.

## Authentication

Smith has no app token or password
([server/src/security.ts](../smith/server/src/security.ts)). A Smith on
127.0.0.1 accepts requests for a loopback host or a Tailscale host
(`*.ts.net`, through `tailscale serve`); a Smith on another address accepts
all hosts. Tailscale or your firewall controls who can reach it. The app
sends no `Origin` header, so the browser cross-origin check does not apply.
`/api/client/manifest` also reports `authentication: { type: "none" }`.

## Event stream

React Native has no `EventSource`. `src/lib/sse.ts` reads the stream with
`expo/fetch`, which streams the response body, parses the SSE frames, and
reconnects with a back-off (and `Last-Event-ID` for the agent list). Each
stream has its own viewer context: `ios-<install>-list` for the list, and
`ios-<install>-<agent>` for each open conversation.

- The list stream gets `agents` events with a revision for each project;
  the app fetches `/api/project-agents-indexes` for the projects that
  changed.
- The conversation stream is for one agent (`/events?agent=`). A tree
  jump replaces the agent with a new one, and the server moves the
  context to it, so the stream follows. It starts with a `state_sync` with
  all items, then gets
  `conversation_delta` events while the answer streams, and `state_sync`
  patches (`itemsPatch`). `src/lib/items.ts` applies them the same way as
  the server's copy (`server/src/core/client-items.ts`); when a patch does
  not fit, the app connects again for all items.

When the app comes back to the foreground, both streams connect again.

## Not done yet

See [PARITY.md](PARITY.md) for the full list. In short:

- Tool profile editing, and notifications while the app is closed (use
  Smith's ntfy topic and the ntfy app).
- Pull request writes (create, reply, resolve, checkout) are tested
  against a fake `gh` only, not against GitHub.

## Decisions

- **Expo SDK 57**, not 58. SDK 58 needs Xcode 27: with Xcode 26.2,
  `expo-modules-jsi` 58 does not compile (`sending 'slot' risks causing
  data races`). SDK 57 builds with Xcode 26.
- **TypeScript 5.9** (the version of `apps/smith`), not the 6.0 of the
  Expo template, so that the workspace keeps one TypeScript for the root
  tools. `expo.install.exclude` keeps `expo install --check` quiet about it.
- **pnpm isolated install** (the repo default). Expo supports it since SDK
  54, so there is no `node-linker` setting.
- **System look**: `PlatformColor` system colors, SF Symbols, native
  large titles, search bar, and toolbar buttons (`Stack.Toolbar`), inset
  grouped lists. The app follows light and dark mode.
- **Markdown with `marked`** and native Text views, not a WebView, so text
  selection, Dynamic Type sizes, and scrolling stay native.
- **Keyboard**: `react-native-keyboard-controller` moves the composer with
  the keyboard and dismisses it interactively.
- **Syntax highlighting from the server** (`POST /api/highlight`, the
  same Shiki as the web), not a highlighter in the app. The app maps the
  Shiki token colors to Xcode-like light and dark colors
  (`src/lib/highlight.ts`). Code that still streams is not highlighted.
- **Native menus** with `@expo/ui` (`MenuView`, a SwiftUI menu) for the
  chips and the "+" button, and `Stack.Toolbar.Menu` in the header. Long
  presses on messages use `ActionSheetIOS`.
- **A viewer context per conversation**: fork and clone select the new
  agent in the context of the request, and a tree jump moves the context
  to the replacement agent. With one context per open agent, a
  conversation stream never changes to another agent by accident. Fork
  and clone use a separate `-ops` context.
- **Fork puts the message in the new composer** from the app (a route
  parameter), because the server sends the fork's editor text to the
  `-ops` context, which has no stream.
- **Attachments**: photos and camera pictures go in the prompt as images
  (base64, like the web). Other files go to `/api/upload`, and the app
  adds their path on the Mac to the message.
- **Agent requests** (`extension_ui_request`): confirm, select, and input
  use native alerts and action sheets; notices are a banner at the top.
- **Sheets**: fork and the tree are form sheets with detents, so the
  conversation stays visible behind them.
- **Row context menus** use the SwiftUI `ContextMenu` of `@expo/ui`
  directly (`ContextMenuRow` in `src/ui/menu.tsx`), not `MenuView`:
  `MenuView` sizes its host to the content, which made the rows wider
  than the screen. The row gets the list width explicitly.
- **Swipe actions** with `ReanimatedSwipeable` (react-native-gesture-handler),
  like Mail: pin and archive on the right, read or unread on the left.
- **Shared sidebar state**: pins, collapsed projects, and the project list
  go to `/api/sidebar-state`, so the web and the app show the same list.
  As on the web, the stored project list wins when the server has one.
  View, filter, and preview settings are per device (`src/lib/prefs.ts`,
  in the keychain like the server address).
- **Previews on by default** on iOS (off on the web): a phone list has the
  room, and Mail and Messages show them.
- **"Show N more"** shows 5 agents, then 10 more (the web: 3 and 3), for
  a phone screen that has room for more rows.
- **Fake model tools**: `scripts/fake-smith.mjs` calls any tool from a
  prompt (`call <tool> {json}`), to test subagents, jobs, and todos
  without a real model.
- **Terminals with xterm.js in a WebView** (`src/terminal/`): the same
  terminal as the web, so colors, cursor moves, and full-screen programs
  work. The WebView only draws; the app holds the terminal WebSocket and
  sends input, so the protocol code is in TypeScript and the page has no
  network access. xterm.js is inlined into the page at install time, so
  the app needs no CDN.
- **A key bar for terminals**: Esc, Tab, Ctrl (for the next key), arrows,
  `|`, `~`, `/`, `-`, ^C, ^D, and paste, above the keyboard, like Blink
  and Termius. The iOS keyboard has none of these.
- **The Agent panel is a screen**, not a side panel: a phone has no room
  for both. The conversation's header button shows a badge with the count
  of running jobs, working subagents, and pending timers, so you see that
  work goes on without opening it.
- **Todo taps**: a tap moves an item on (to do, in progress, done), and
  touch and hold gives every status, Edit, and Remove. The web uses a
  status menu; a tap is faster on a phone.
- **The browser view zooms natively** (a `ScrollView` with
  `maximumZoomScale`): the agent's page is desktop size. Touch points come
  in the image's own coordinates, so clicks land in the right place at any
  zoom. When zoomed in, one finger pans the view; at 1×, it scrolls the
  page.
- **Browser address**: a bare `localhost`, IP, or `.local` address opens
  with http, others with https.
- **Workspace screens per agent**: the routes are under
  `agent/[id]/` (terminal, files, file, changes, diff, commit, branches,
  github, pr, issue, run), so each one knows its agent and folder. The
  folder comes as a route value, or from the agent list.
- **Terminal tabs per device**: as on the web, where each browser window
  has its own tabs, a tab is a key (`clientKey`) that the app keeps; the
  shell stays on the Mac and the tab attaches to it again.
- **The file editor is a plain text field**, not a code editor: iOS has
  no CodeMirror, and a WebView editor would lose the native keyboard,
  selection, and Dynamic Type. The viewer has the syntax colors.
- **`open_file` shows a banner, not the file**: the web opens it in the
  side panel; on a phone a new screen would take the user away from the
  conversation. The banner and the card open it.
- **Highlight entities**: Shiki writes `<` as `&#x3C;`; the app now decodes
  every numeric entity (this also fixed code blocks with generics in the
  conversation).
- **No explicit status bar style**: iOS 13 and later choose light or dark
  text from the appearance by themselves. An explicit style from
  `useColorScheme` was wrong after the appearance changed while the app
  was in the background.
- **GitHub writes are not tried on a live repository**: the tests used a
  public repository (`octocat/Hello-World`) read-only, so comment, review,
  merge, and close are built on the web's routes but not run.
- **One machine at a time**: the web sidebar shows the agents of all
  machines. On a phone, one list per machine is easier to read, so the app
  shows the agents of one machine; the machine menu shows the others with
  their waiting and working counts. The app keeps the shown machine.
- **Remote machines through the hub**: the app changes only its base URL
  to `<hub>/m/<machineId>`. The hub's proxy passes the API, the event
  stream, and the WebSockets on, so no screen needs to know the machine.
- **`fake-smith` is a launcher**: it sets `SMITH_SUPERVISED=1` and starts
  Smith again on exit code 75, so Restart can be tried. `--root` uses the
  folders of an earlier run again.
- **No live remote machine in the tests**: a remote machine needs SSH to
  another computer with its own Smith. The tests used unreachable SSH
  targets for the offline, connecting, disabled, and removed states, and
  the hub for the server section.
- **Notifications from the machine summaries**: the hub's machine list
  (`/api/machines/events`) has the busy and question state of every agent
  on every machine, so one stream gives the notifications of all machines.
  The app compares each snapshot with the last one. They come while the
  app runs: iOS stops its connections soon after it goes to the
  background. Real push (APNs) would need a server change and an Apple
  key; Smith's ntfy topic already gives notifications when the app is
  closed, so the app points to it.
- **Settings on the server stay on the server**: the agent settings,
  profiles, MCP servers, and providers are the same routes as the web
  (`/api/settings/agent`, ...), so a change shows in the web app at once.
  Device settings (`prefs.ts`) stay on the device, like the web's local
  storage.
- **Text settings use a prompt**: `Alert.prompt` shows the setting's
  description and its value; it is native, and the settings are short.
- **Haptics through `lib/haptics.ts`**: every screen imports it in place of
  `expo-haptics`, so the Haptics switch turns all of them off.
- **iPad uses the native split view**: expo-router's `SplitView`
  (`UISplitViewController`, react-native-screens' Fabric-only "gamma"
  components, which expo-router's config plugin turns on). The routes moved
  into the `(app)` group with the stack, so the split view can be the
  root; the URLs did not change. The sidebar is the agent list
  (`ui/agents-list.tsx`) with its own header, because it is not in a
  stack. An agent from the sidebar takes the place of the detail's root,
  so the detail has no back button to an empty screen.
- **The detail column's safe area**: on iOS 26 the detail column lies
  under the floating sidebar. The navigation bar follows the column's
  safe area, React Native content does not, so a safe area provider in the
  column measures it and each screen's content gets it as padding.
- **Offline prompts in a file**: a prompt that fails with a network error
  or the hub's 503 (machine not online) goes to
  `offline-prompts.json` in the app's document folder, not the keychain,
  because it can have images. `OfflinePromptSender` in the root layout
  sends the queue in order when the machine list shows the machine online,
  when the app comes back to the front, and every 15 s while prompts wait.
  A prompt that the server refuses is dropped with an alert that shows its
  text, as the web drops it with a toast.
- **Line comments in memory, in the web's format**: a comment on a line of
  a file or a diff stays in memory for its agent until the next message,
  like the web's composer. `lib/line-comments.ts` copies the web's prompt
  format (`buildComposerPromptMessage`), so the agent gets the same text
  from both apps.
- **Diagrams in a WebView, libraries from a CDN**: Mermaid diagrams and
  Vega charts use the web's libraries (mermaid 12, vega 6, vega-lite 6,
  vega-embed 7), loaded by a WebView from jsDelivr. Bundled, they would add
  several MB to the app for a feature that answers use rarely. Without a
  network, the card shows the source. The page posts its height, so the
  card fits the drawing.
- **Pull requests through a fake `gh`**: creating a pull request, review
  threads (reply, resolve), and checkout use the web's server endpoints,
  so the server's own `git` and `gh` calls do the work. `fake-smith.mjs`
  puts `scripts/fake-gh.mjs` first on Smith's `PATH` as `gh`, with a bare
  git remote for the `pr-demo` project; the fake keeps its pull requests
  and threads in `fake-gh.json`. It answers only for repositories under
  `$FAKE_GH_REMOTES` and sends other calls to the real `gh`. The writes
  were not tried against GitHub.
- **The browser's file chooser with the iOS pickers**: when a page opens a
  file input, the Browser screen shows a banner. Choose offers Photo
  Library, Take Photo, and Files, and sends the files to the server's
  browser as base64, as the web does with its file input.
- **Machine order and hidden machines per device**: they are in the app's
  preferences, as the web keeps them per browser. The machine menu and the
  Machines screen follow the order; the machine on screen never hides.
- **A Reorder sheet for drag and drop**: `react-native-reorderable-list`
  (JavaScript only, on Reanimated) drags projects, pins, and machines in
  one sheet. A drag in the agent list would fight with its swipe actions
  and context menus, so the list keeps Move Up and Move Down in its menus.
  Projects and pins save to the server's sidebar state, shared with the
  web.
- **Keyboard shortcuts in a local Expo module**: `modules/smith-key-commands`
  (Swift) puts the commands of the shown screen in the iPad menu bar as
  `UIKeyCommand`s, so holding ⌘ shows them with their titles, and sends
  each press to JavaScript. It is in the repo, and autolinking finds it,
  so `expo prebuild` keeps it. No maintained library does menu-bar
  commands with titles on the New Architecture. Screens register their
  commands with `useKeyCommands` and `useScreenKeyCommands`
  (`lib/key-commands.ts`). The letters are the web's, with ⌘ in place of
  its Control, because iPadOS apps use ⌘. ⌘C, ⌘X, and ⌘V stay with text
  editing, so Archive is ⇧⌘⌫, and a key that the system menus use stays
  with the system. The Commands palette (⌘K, or Commands… in the list
  menu) lists the same commands, so they are also there without a
  keyboard.
