# Smith for iOS (native)

A native iPhone and iPad app for [Smith](../../README.md), in Swift and
SwiftUI. It talks to a Smith server over its HTTP API and its event stream
(Server-Sent Events). It has the main features only; the React Native app on
the `ios-app` branch (`apps/ios`) has full parity.

|                                 | Light                                                        | Dark                                                        |
| ------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------- |
| Agents                          | ![](docs/screenshots/iphone-agents-light.png)                | ![](docs/screenshots/iphone-agents-dark.png)                |
| Subagents                       | ![](docs/screenshots/iphone-subagents-light.png)             | ![](docs/screenshots/iphone-subagents-dark.png)             |
| Subagents, parent closed        | ![](docs/screenshots/iphone-subagents-collapsed-light.png)   | ![](docs/screenshots/iphone-subagents-collapsed-dark.png)   |
| Subagent and its parent link    | ![](docs/screenshots/iphone-subagent-conversation-light.png) | ![](docs/screenshots/iphone-subagent-conversation-dark.png) |
| Parent's Subagents menu         | ![](docs/screenshots/iphone-subagents-menu-light.png)        | ![](docs/screenshots/iphone-subagents-menu-dark.png)        |
| Conversation                    | ![](docs/screenshots/iphone-conversation-light.png)          | ![](docs/screenshots/iphone-conversation-dark.png)          |
| Code blocks                     | ![](docs/screenshots/iphone-code-light.png)                  | ![](docs/screenshots/iphone-code-dark.png)                  |
| Code blocks, diff               | ![](docs/screenshots/iphone-code-diff-light.png)             | ![](docs/screenshots/iphone-code-diff-dark.png)             |
| Earlier messages load           | ![](docs/screenshots/iphone-history-loading-light.png)       | ![](docs/screenshots/iphone-history-loading-dark.png)       |
| More menu                       | ![](docs/screenshots/iphone-more-menu-light.png)             | ![](docs/screenshots/iphone-more-menu-dark.png)             |
| Agent panel                     | ![](docs/screenshots/iphone-agent-panel-light.png)           | ![](docs/screenshots/iphone-agent-panel-dark.png)           |
| Job output                      | ![](docs/screenshots/iphone-job-output-light.png)            | ![](docs/screenshots/iphone-job-output-dark.png)            |
| Model menu                      | ![](docs/screenshots/iphone-model-menu-light.png)            | ![](docs/screenshots/iphone-model-menu-dark.png)            |
| Effort menu                     | ![](docs/screenshots/iphone-effort-menu-light.png)           | ![](docs/screenshots/iphone-effort-menu-dark.png)           |
| Composer                        | ![](docs/screenshots/iphone-composer-empty-light.png)        | ![](docs/screenshots/iphone-composer-empty-dark.png)        |
| Composer, text                  | ![](docs/screenshots/iphone-composer-text-light.png)         | ![](docs/screenshots/iphone-composer-text-dark.png)         |
| Composer, several lines         | ![](docs/screenshots/iphone-composer-multiline-light.png)    | ![](docs/screenshots/iphone-composer-multiline-dark.png)    |
| Composer, pasted images         | ![](docs/screenshots/iphone-composer-images-light.png)       | ![](docs/screenshots/iphone-composer-images-dark.png)       |
| Working: Stop and the queue     | ![](docs/screenshots/iphone-working-light.png)               | ![](docs/screenshots/iphone-working-dark.png)               |
| Queue line while it works       | ![](docs/screenshots/iphone-queue-light.png)                 | ![](docs/screenshots/iphone-queue-dark.png)                 |
| Queue drawer                    | ![](docs/screenshots/iphone-queue-drawer-light.png)          | ![](docs/screenshots/iphone-queue-drawer-dark.png)          |
| Queue drawer, paused after Stop | ![](docs/screenshots/iphone-queue-paused-light.png)          | ![](docs/screenshots/iphone-queue-paused-dark.png)          |
| Question (choice)               | ![](docs/screenshots/iphone-question-light.png)              | ![](docs/screenshots/iphone-question-dark.png)              |
| Question (form)                 | ![](docs/screenshots/iphone-question-form-light.png)         | ![](docs/screenshots/iphone-question-form-dark.png)         |
| New agent                       | ![](docs/screenshots/iphone-new-agent-light.png)             | ![](docs/screenshots/iphone-new-agent-dark.png)             |
| Archived                        | ![](docs/screenshots/iphone-archived-light.png)              | ![](docs/screenshots/iphone-archived-dark.png)              |
| Settings                        | ![](docs/screenshots/iphone-settings-light.png)              | ![](docs/screenshots/iphone-settings-dark.png)              |
| Connect                         | ![](docs/screenshots/iphone-connect-light.png)               | ![](docs/screenshots/iphone-connect-dark.png)               |

On iPad, the agent list is a sidebar next to the conversation:

![](docs/screenshots/ipad-agents-light.png)
![](docs/screenshots/ipad-agents-dark.png)
![](docs/screenshots/ipad-subagents-light.png)
![](docs/screenshots/ipad-subagents-dark.png)
![](docs/screenshots/ipad-agent-panel-light.png)
![](docs/screenshots/ipad-agent-panel-dark.png)

More iPad screens are in [docs/screenshots](docs/screenshots).

## What it does

- **Connect**: enter the server address (`https://<mac>.<tailnet>.ts.net`, or
  `http://127.0.0.1:3141` in the simulator). The app checks
  `/api/system/health` and saves the address. Settings shows the server
  version and lets you change the server.
- **Agents**: grouped by project in the order of the web sidebar, with a
  Pinned section, the time of the last activity, and the state (working,
  waiting for you, pending, unread). Search, pull to refresh, and live
  updates from the event stream. Swipe or touch and hold a row to pin,
  mark as read or unread, rename, or archive. Archived agents (in the More
  menu) can be restored.
- **Subagents** show under their parent, one step in for each level, with a
  turn arrow, the same state dot, and a smaller title. A parent has a count
  and a chevron to open or close its subagents; a closed parent shows a
  spinner when a hidden subagent works and an orange dot when one waits for
  you. A subagent whose parent is archived shows at the top level with
  "Subagent". Search lists the matching subagents flat, with "in <parent>".
  In a conversation, a subagent shows a link to its parent above the title,
  and a parent has a Subagents submenu in the More menu.
- **Header**: Back (and the parent link) and one More button (…). More has
  Agent Panel (with what runs, for example "1 job running"), a Subagents
  submenu, Rename, Pin, Mark as Unread, and Archive or Restore. A dot on
  More shows when a job runs or a subagent works.
- **Conversation**: your messages as bubbles, the agent's answers as
  Markdown (headings, lists, quotes, tables, and code blocks). Thinking is
  collapsed. Tool calls are one-line rows; a tap
  shows the arguments and the output. The answer streams live. As on the
  web, a message you send moves to the top of the view (the keyboard goes
  away), and the reply grows below it into reserved room; the view does not
  follow the reply, and your own scroll stays where you put it. Scroll to
  Bottom shows when the end is below the view. The conversation shows only
  when it is loaded and placed at its end ("Loading agent…" until then).
- **Earlier messages**: the server sends the newest items; scroll up and a
  spinner at the top loads the page before (50 items,
  `/api/agent/history`), without a move of the rows on screen, also while
  an answer streams at the end. At the first message, "Start of
  conversation" shows.
- **Code blocks** with syntax colors (Xcode's light and dark themes) for
  TypeScript and JavaScript, Swift, Python, shell, JSON, YAML, HTML, CSS,
  Go, Rust, diff, and Markdown; a language label, a copy button, and a
  sideways scroll. A diff has green and red lines.
- **Agent panel** (More, Agent Panel): a sheet on iPhone (medium and
  large), an inspector next to the conversation on iPad. It has the plan
  (todo), jobs (tap for the live output, which follows the end; swipe or
  Stop), timers and watches (swipe to cancel, with a confirmation), and
  subagents (tap to open). It updates live (`agent_extensions` events).
- **Composer**, like the Claude app: one Liquid Glass container with the
  attached images (thumbnails with a remove button), the multiline text,
  and a toolbar row: "+" (Photo Library, Camera, Files, Paste Image), one
  model-and-effort button ("Fake Model Medium": a menu with a Model and an
  Effort submenu, each with the current choice as a subtitle), a
  context-use ring, and Send. Send becomes Stop while
  the agent works; with text, it queues a follow-up, and touch and hold
  steers instead.
- **Steer and queue**: above the composer, one line shows the count and
  the next message. A tap opens the queue drawer, with a Steer and a
  Follow-up section as on the web. Touch and hold a message and drag it to
  reorder, also into the other section (an empty section has a drop
  target). Swipe right for Steer Now (or Move to Follow-up), left to
  remove; tap to edit. After a Stop the queue is paused: the line and the
  drawer have Resume, and the drawer has Clear. Notices of other agents, jobs, watches, and timers show
  with their icon and are not editable; in the conversation they are
  compact cards. The queue follows the server live, also when the web
  changes it.
- **Image paste**: paste images from Photos, Safari, screenshots, or any
  app with the Paste menu or ⌘V; they become attachments (up to 8), not
  text. A paste of text works as usual.
- **Questions** (`ask_user`): choice, multi, confirm, text, and form cards,
  with "Other answer" when the agent allows it.
- **New agent**: pick a project (or type a folder on the Mac) and write the
  first message.
- **Notifications** while the app runs: an agent finished a turn or waits
  for your answer. A tap opens the agent.

## Build and run

You need Xcode 26.2 or later (iOS 26 SDK). The Xcode project is generated
from `project.yml` with [XcodeGen](https://github.com/yonaskolb/XcodeGen),
and the generated `Smith.xcodeproj` is in git, so a clean checkout builds
without XcodeGen:

```sh
cd apps/ios-swift
xcodebuild -project Smith.xcodeproj -scheme Smith \
  -destination 'generic/platform=iOS Simulator' build
```

After a change to `project.yml` (or after you add or remove a file), run
`xcodegen generate` (`brew install xcodegen`) and commit the project.

### Run it in the simulator

```sh
scripts/run-sim.sh "iPhone 17 Pro"                      # or a simulator UDID
scripts/run-sim.sh "iPhone 17 Pro" -server http://127.0.0.1:3263
```

The script builds, installs, and starts the app. Launch arguments for
checks and screenshots (they are not saved):

| Argument                             | Effect                           |
| ------------------------------------ | -------------------------------- |
| `-server <url>`                      | Use this server (skips Connect). |
| `-openAgent smith:s18`               | Open this agent.                 |
| `-openSheet new\|archived\|settings` | Open a sheet.                    |
| `-noNotificationPrompt YES`          | Do not ask for notifications.    |
| `-openPanel YES`                     | Open the Agent panel.            |
| `-historyDelay <seconds>`            | Hold back each earlier page.     |

Or open `Smith.xcodeproj` in Xcode and Run.

### A Smith to test with

Use your own Smith with a fake model, never your real one:

```sh
pnpm install && pnpm --filter @smith/server build   # one time, from the repo root
node apps/ios-swift/scripts/fake-smith.mjs --port 3263
```

It starts a fake OpenAI-compatible model and a Smith on
`http://127.0.0.1:3263` with temporary data and Pi folders (in
`$TMPDIR/smith-ios-swift-*`), and makes a few agents in two demo projects.
A prompt with "slow" streams slowly (to try Stop and the queue), "think"
streams a thinking block, "no tools" skips the `ls` tool call, and "ask"
makes the model ask a question first (add "multi", "confirm", "text", or
"form" for the other kinds; it asks again in a later turn). It has two
models, Fake Model and Fake Model Fast. "code samples" answers with a code block in
each language. It is adapted from `apps/ios/scripts/fake-smith.mjs`
on the `ios-app` branch, without its fake GitHub.

### Run it on an iPhone or iPad

1. Open `Smith.xcodeproj` in Xcode. In the Smith target, Signing &
   Capabilities, pick your team (and change the bundle ID
   `net.aliabbas.smith.native` if Xcode says it is taken).
2. Pick your device and Run.
3. The device must reach your Mac. With Tailscale on both, expose Smith with
   `tailscale serve --bg 3141` on the Mac and enter
   `https://<mac>.<tailnet>.ts.net` in the app.

## Tests

```sh
# Unit tests: SSE parsing, event decoding, the conversation reducer,
# Markdown blocks, questions, agent order, server addresses, image
# processing (type detection, scaling down, HEIC/TIFF to JPEG, byte limit),
# earlier pages (prepend, overlap, gap, window moves), the Agent panel's
# decoding, and the syntax tokenizer (each language, a 2000-line block).
xcodebuild -project Smith.xcodeproj -scheme Smith \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' test

# UI flows against a fake Smith (they start agents; never use your real Smith):
# new agent → question → answer; send, queue, and stop; a notification;
# paste two images, then text, then one more image (Paste menu);
# queue then Steer Now (the steer goes in during the turn, the follow-up
# after it, each message once in order); in the drawer: edit, remove,
# drag to reorder, Stop → paused, drag into the empty Steer section, Move to
# Follow-up, Resume; a queue change from another client shows live.
TEST_RUNNER_SMITH_SERVER=http://127.0.0.1:3263 \
xcodebuild -project Smith.xcodeproj -scheme SmithUITests \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -only-testing:SmithUITests/FlowTests -only-testing:SmithUITests/QueueFlowTests test

# Subagents: open by default, close and open (also after a restart), a
# nested parent, an orphan, open a subagent, its parent link, the parent's
# Subagents menu, search with the parent's name, a pinned parent's tree.
# Make the tree first (two levels; working, waiting, and done subagents):
node scripts/seed-subagents.mjs http://127.0.0.1:3263 <project folder>
TEST_RUNNER_SMITH_SERVER=http://127.0.0.1:3263 \
xcodebuild -project Smith.xcodeproj -scheme SmithUITests \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -only-testing:SmithUITests/SubagentTests test

# The model chip's Model and Effort submenus open and pick (idle and while
# a turn streams); a composer message answers an open question; a sent
# message goes to the top and stays while the reply streams, your scroll
# stays, a tool row does not move the view. Any agent of the fake:
TEST_RUNNER_SMITH_SERVER=http://127.0.0.1:3263 TEST_RUNNER_MENU_AGENT=smith:s18 \
xcodebuild -project Smith.xcodeproj -scheme SmithUITests \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 300 \
  -maximum-test-execution-time-allowance 400 \
  -only-testing:SmithUITests/ModelMenuTests -only-testing:SmithUITests/ChatAnswerTests \
  -only-testing:SmithUITests/ScrollBehaviorTests test

# Earlier messages (scroll up while an answer streams: each page goes in
# without a move, up to "Start of conversation", each message once), code
# blocks in each language, and the Agent panel (the More dot and text, the
# plan, a job's output that streams, a timer's confirmation, a subagent).
# Make the agents first; it prints the TEST_RUNNER_*_AGENT lines:
node scripts/seed-extras.mjs http://127.0.0.1:3263 <project folder>
TEST_RUNNER_SMITH_SERVER=http://127.0.0.1:3263 TEST_RUNNER_HISTORY_AGENT=… \
TEST_RUNNER_CODE_AGENT=… TEST_RUNNER_PANEL_AGENT=… \
xcodebuild -project Smith.xcodeproj -scheme SmithUITests \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 420 \
  -maximum-test-execution-time-allowance 480 \
  -only-testing:SmithUITests/HistoryTests test
```

The UI tests skip when `TEST_RUNNER_SMITH_SERVER` is not set. Use any
simulator with iOS 26 (`xcrun simctl list devices`); the checks here ran on an
iPhone 16 Pro and an iPad Pro 11-inch (M5), both iOS 26.2.

### Screenshots

On a fresh fake Smith:

```sh
scripts/prepare-screenshots.sh http://127.0.0.1:3263      # prints TEST_RUNNER_SHOT_AGENTS=…
node scripts/seed-subagents.mjs http://127.0.0.1:3263 <smith-demo folder>
node scripts/seed-extras.mjs http://127.0.0.1:3263 <smith-demo folder>
# TEST_RUNNER_SHOT_EXTRAS=<HISTORY_AGENT>,<CODE_AGENT>,<PANEL_AGENT> from seed-extras:
TEST_RUNNER_SHOT_AGENTS=… TEST_RUNNER_SHOT_EXTRAS=… \
  scripts/screenshots.sh http://127.0.0.1:3263 <iphone-udid> <ipad-udid>
```

`screenshots.sh` runs `SmithUITests/ScreenshotTests` in light and dark mode
on each simulator and writes `docs/screenshots/<device>-<screen>-<mode>.png`.

## Layout

```
project.yml              XcodeGen spec (targets Smith, SmithTests, SmithUITests)
Smith/
  SmithApp.swift         the app: Connect, or the main view
  Model/                 API types (Codable), JSONValue, the conversation
                         reducer (ConversationState), Markdown blocks, Question
  Networking/            SmithClient (URLSession, async/await), EventStream (SSE)
  Stores/                @Observable stores: AppModel (server), AgentsStore
                         (list), ConversationStore (one agent), Notifier
  Support/Format.swift   relative times, paths, tool summaries, agent order
  Views/                 SwiftUI views
SmithTests/              unit tests (Swift Testing)
SmithUITests/            UI flows and screenshots (XCTest)
scripts/                 fake Smith, simulator run, screenshots
```

## How it talks to Smith

- **No token.** Smith has no app token. A Smith on 127.0.0.1 accepts
  requests for a loopback or Tailscale host; Tailscale or your firewall
  controls who can reach it (`apps/smith/server/src/security.ts`). The app
  sends no `Origin` header.
- **Viewer contexts.** The server keeps a viewer context per client (its
  selected agent). The app uses `iosn-<install>-list` for the list,
  `iosn-<install>-<agent>` for each open conversation, and
  `iosn-<install>-new` for new agents.
- **Agent list.** The list stream (`/events?context=…-list`) sends an
  `agents` event with a revision for each project; the app fetches the
  projects that changed from `/api/project-agents-indexes`. Projects and pins
  come from `/api/sidebar-state`, which all devices share.
- **Conversation.** The conversation stream (`/events?context=…&agent=…`)
  starts with a `state_sync` with all items. Then `conversation_delta`
  events stream the answer, and `state_sync` events bring patches
  (`itemsPatch`). `ConversationState` applies them as the server's copy does
  (`server/src/core/client-items.ts`); when a patch does not fit, or an
  operation is unknown, the app connects again for all items.
- **Actions.** `/api/prompt` (with `streamingBehavior` while the agent
  works), `/api/abort`, `/api/model`, `/api/thinking`,
  `/api/pending-message/remove`, `/api/pending-messages/start`,
  `/api/agent/answer`, `/api/agent/rename`, `/api/agents/delete` (archive),
  `/api/agents/archived`, `/api/agent/restore`, `/api/agent/read-state`, and
  `/api/agent/new` with `/api/prompt?agentKey=` for a new agent.
- Both streams connect again with a back-off, and at once when the app
  comes back to the foreground.

## Decisions

- **XcodeGen, with the generated project in git.** `project.yml` is short
  and easy to review; the committed `Smith.xcodeproj` means that a clean
  checkout builds with plain `xcodebuild`.
- **iOS 26 only, Swift 6 language mode** with complete strict concurrency.
  Stores are `@MainActor @Observable` classes; model types are `nonisolated`
  `Sendable` structs, so decoding is not tied to the main actor.
- **No third-party packages.** Markdown uses a small block parser
  (`Model/Markdown.swift`: headings, lists, quotes, code fences, tables,
  rules) and Foundation's `AttributedString(markdown:)` for inline text.
  It covers what agents write, keeps native text selection and Dynamic
  Type, and needs no dependency. Line breaks inside a paragraph are kept
  (as in chat apps), not joined.
- **SSE on `URLSession.bytes`.** The app reads the stream byte by byte and
  splits lines itself, because `AsyncBytes.lines` skips the empty lines
  that end SSE events. The request timeout is 45 s; the server sends a
  keepalive every 15 s.
- **One reducer, tested.** `ConversationState` is a value type with pure
  `apply` functions, so the delta and patch logic has unit tests without a
  server.
- **Loading without a jump.** The conversation renders hidden behind
  "Loading agent…" until the first full `state_sync` is in and the scroll
  view sits at its end (`defaultScrollAnchor(.bottom)` and two
  `scrollTo(edge: .bottom)` passes), then shows. A burst of simulator
  screenshots of a 90-message agent showed no partial frame and no jump.
- **No following the end, as on the web** (the shadcn MessageScroller
  defaults there: no auto-scroll, no peek of the previous item). When a
  new user message comes in soon after a send from this app, the view
  scrolls it to the top by ID (0.3 s), with room below the last row
  (`reserve`: the visible height minus what is below the message), which
  shrinks as the reply grows. The size-change anchor is the top, so new
  text and tool rows below do not move the view. A pixel scroll landed in
  the wrong place while the keyboard showed, so the keyboard goes away on
  send and the scroll is by ID. Scroll to Bottom removes the room and goes
  to the last row.
- **Send while the agent works = follow-up**, the safe default; steer is in
  the Send button's menu (touch and hold).
- **A message while a question waits answers it**, as on the web: the
  composer says "Type your answer…", and Send (labeled Send Answer) sends a
  steer, which the server takes as the answer of `ask_user`, with its
  images, and does not send again. The card shows "You answered in chat";
  nothing is queued.
- **Queue changes go through the server's queue, as on the web.** Steer
  Now, Move to Follow-up, edit, and reorder hold the queue
  (`/api/pending-messages/hold`), write it again
  (`/api/pending-messages/reorder` with the new order, lanes, and text), and
  resume it when it was not paused, so no prompt goes out with old text.
  The rows change at once in the app, and the next `state_sync` confirms
  them (or puts them back on an error). The queue is in delivery order:
  steers first. A drag across the lane boundary changes the lane.
- **The queue is a line and a drawer**, not a stack above the composer: the
  line keeps the conversation in view, and the drawer (a sheet, medium and
  large) has room for the sections, the drag, and the editor (a pushed
  page, not a second sheet). The sheet belongs to the composer, so it stays
  open while the server holds and writes the queue again.
- **Drag without an edit mode.** A List with `onMove` drags a row after a
  touch and hold, so the rows keep their taps and swipes. The headings are
  rows of the same list, so a drag can cross into the other lane; the
  message takes the lane of the heading above it. An empty lane has a
  placeholder row, which is not `moveDisabled`, because a List does not
  drop next to a `moveDisabled` row; a drag of the placeholder changes
  nothing. Rows have no context menu, because touch and hold starts the
  drag. VoiceOver has Move Up and Move Down actions.
- **The fake model runs tool steps** ("N slow steps"), so a steer has tool
  boundaries to go in at. The fake Smith is the real server with a fake
  model, so the queue, the hold, the steer delivery, and the pause after a
  Stop are the server's own.
- **Composer like the Claude app.** The controls under the field were hard
  to see, so they moved into the composer container. All toolbar controls
  have the same height (32 pt, scaled with Dynamic Type), and the toolbar
  stays at the bottom while the text grows (up to 8 lines, then it
  scrolls). The container is at most 760 pt wide and centered on iPad.
- **A `UITextView` for the text** (`ComposerTextView`), because SwiftUI's
  `TextField` cannot take an image paste. It overrides
  `canPerformAction(_:withSender:)` (so Paste shows when the pasteboard has
  only an image) and `paste(_:)`: images go to the attachments, text goes
  in as text. The standard Paste menu, ⌘V, and the keyboard's paste button
  all call `paste(_:)`. It reads the original bytes from each pasteboard
  item provider, so several images paste at once. The "+" menu also has
  Paste Image.
- **Image processing** (`Model/ImageProcessing.swift`, ImageIO, off the main
  actor): the type comes from the first bytes. PNG, JPEG, GIF, and WebP go
  as they are when they are at most 2048 px on the long side and 3.75 MB
  (5 MB as base64, Anthropic's limit). Other types (HEIC, TIFF) and bigger
  images are scaled down to 2048 px with the EXIF orientation applied, and
  encoded as JPEG (quality 0.85, lower until it fits), or PNG when the image
  has transparency and fits. The web client sends pasted images as they are
  (PNG, JPEG, GIF, WebP inline; at most 8); a phone photo is often 4000 px
  and HEIC, so the app scales it. The server takes up to 64 MB per request.
- **Notifications are local** and only while the app runs (no push
  server). They fire when an agent becomes unread-done or starts to wait,
  not for the agent on screen. The app asks for permission when the agent
  list first shows.
- **One model-and-effort button**: the model name, then the effort in
  muted text, without icons. On a narrow screen the model name truncates,
  never the effort. Its menu has two native submenus, Model and Effort,
  each a `Picker(.menu)`, which gives the checkmark and the current choice
  as the subtitle without custom rows. With more than 6 models from more
  than one provider, Model groups them by provider. Effort hides when the
  model has no levels. The menu is an `Equatable` view of plain values
  (`ModelMenu`), so a streamed word does not build it again: on an iPhone
  the Model submenu did not open while the composer drew again.
- **Native look.** `NavigationSplitView` (sidebar on iPad, stack on iPhone),
  large titles, inset lists, system colors, SF Symbols, Liquid Glass for the
  composer and its buttons, `sensoryFeedback` haptics. The accent color is
  orange; the app icon is the Smith icon of the React Native app.
- **Server address in `UserDefaults`**, not the Keychain: it is not a
  secret (Smith has no token).
- **App Transport Security allows HTTP** (`NSAllowsArbitraryLoads`), because
  a Smith on a LAN or in the simulator often has no TLS. Tailscale serve
  gives HTTPS when you want it.
- **Archive** uses `/api/agents/delete`, as the web does (Smith archives;
  it does not delete). The server refuses to archive a working agent; the
  app shows its message.
- **Bundle ID** `net.aliabbas.smith.native`, so it can sit next to the React
  Native app (`net.aliabbas.smith`) on one device.

- **Subagent tree like the web's** (`pinned-agent-tree.ts`): a subagent
  sits under its parent in the parent's group. A pinned parent takes its
  subtree into Pinned, and those rows leave the project; a pinned subagent
  under a pinned parent shows only in the parent's tree. Agents in a parent
  loop show at the top level. Indent stops at 4 levels.
- **Open or closed is kept per agent on the device** (`UserDefaults`, only
  for agents that still exist). Without a choice, a parent is open when a
  subagent in its subtree works or waits, else closed. The count is the
  whole subtree.
- **The disclosure is a small capsule button in the row**, not a List
  `DisclosureGroup`: the row keeps its tap (open the agent), swipes, and
  menu, and the button has its own target. VoiceOver reads the subagent
  count and state, and the button says "Show/Hide N subagents".
- **Search is flat**: matching subagents show without their tree, with
  "in <parent>", so a match never hides under a closed parent.
- **Parent link above the title** (a `principal` toolbar item) instead of a
  back-stack change: on iPhone and iPad it replaces the open agent, like a
  tap in the list.
- **Earlier pages are kept apart from the server's window**
  (`ConversationState.older`), so the patches of the live window apply as
  before. A page goes in only when it meets the first loaded item (no
  gap); items that the window holds again are dropped, and items that the
  window lets go move into `older`. Another agent starts again.
- **A held row, not an anchor change.** The scroll view keeps one fixed
  size-change anchor (top); a changing anchor made the lazy stack lay out
  again and again (a 100% CPU hang), and neither anchor kept the rows in
  place when a page went in above. Just before a page goes in, the app
  holds the top row on screen (each row reports its place in the content,
  through a coordinate space on the stack). Then it scrolls to that row by
  ID, or by the growth of the content when the ID scroll does not bring
  it, and then by pixels to the row's old place, every 50 ms for 3 s while
  the stack measures the new rows. Corrections that followed each move of
  the row worked on iPhone but not on iPad, where the stack did not always
  report the row again. A row's frame stays known when it leaves the lazy
  stack (with a set of the rows in the stack): a row that comes back at
  the same place does not report its frame again, and without this the
  app sometimes found no row to hold. Your own drag ends the hold. A page loads when the
  spinner comes into the lazy stack; no second page loads during a hold,
  and the next one loads after it when the spinner still shows.
- **A small built-in tokenizer** (`Model/SyntaxHighlighter.swift`), not a
  package: keywords, types, strings, numbers, comments, functions, and
  attributes for each language, and line rules for diff, Markdown, YAML,
  HTML, and CSS. It is good enough to read, not a parser. A 2000-line block
  takes about 1 s in the simulator, so the colors come from a detached
  task and an `NSCache` (by language and code); the plain text shows
  until then. The colors are dynamic `UIColor`s, so a cached block follows
  light and dark mode.
- **Agent panel: an inspector only with room for it.** On an iPad with at
  least 700 pt for the conversation (landscape, a wide window), the panel
  is an inspector beside it; with less room, and on iPhone, it is a sheet.
  An inspector in a narrow width covers the conversation, and its bar items
  go into the conversation's bar (even when it is hidden), so the panel in
  an inspector has its own header row, not a navigation bar, and an
  iPhone gets no inspector at all. A job's output opens in a sheet on
  iPad, because a page pushed from the inspector went to the outer
  navigation stack and covered the conversation. The panel reads
  `/api/agent/extensions` (lenient: a part that does not decode is empty)
  when the stream opens and after each `agent_extensions` event (150 ms
  debounce). The job output polls `/api/agent/job/log` each second while
  it shows.
- **One More button in the header**, with a dot (`.badge`) when a job runs
  or a subagent works; a custom overlay dot did not render in the toolbar.
  Menu rows have a title and a subtitle ("1 job running", "3 subagents").
  The menu is an `Equatable` view of plain values, so a list update while
  a subagent works does not build it again (an open menu that was built
  again lost the tap on its Subagents submenu).
- **`seed-subagents.mjs` makes the tree through the fake model's
  `call spawn_subagent {json}`**. The fake reads trigger words ("slow
  steps", "ask") anywhere in a prompt, so the goals of nested subagents
  hold them as `\u` escapes, and the parent does not act on them itself.

## Not done

- Terminals, files, git review, pull requests, multiple machines, and
  settings beyond the server address (by design for this version).
- Project collapse and project reorder.
- Model and thinking choice for a new agent (it uses the server default;
  change them in the conversation after the first message).
- Editing the images of a queued message, adding a new row inside the
  queue (as the web's queue editor does), slash commands, fork, and tree.
- In the Agent panel: the agent's profile, instructions, and tools, editing
  the plan, and a new timer or watch.
- Extension dialogs (`extension_ui_request`: confirm, select, input).
- Push notifications when the app is closed (use Smith's ntfy topic).
- Syntax colors for other languages (they show as plain monospaced text).
- Tested in the simulator only, not on a physical device. The UI test
  pastes with the Paste menu; XCUITest's `typeKey("v", .command)` does not
  reach the app with the simulator's software keyboard, so ⌘V on a hardware
  keyboard is not tested (it calls the same `paste(_:)`).
