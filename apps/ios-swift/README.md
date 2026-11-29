# Smith for iOS (native)

A native iPhone and iPad app for [Smith](../../README.md), in Swift and
SwiftUI. It talks to a Smith server over its HTTP API and its event stream
(Server-Sent Events). It has the main features only; the React Native app on
the `ios-app` branch (`apps/ios`) has full parity.

|                                | Light                                                | Dark                                                |
| ------------------------------ | ---------------------------------------------------- | --------------------------------------------------- |
| Agents                         | ![](docs/screenshots/iphone-agents-light.png)        | ![](docs/screenshots/iphone-agents-dark.png)        |
| Conversation                   | ![](docs/screenshots/iphone-conversation-light.png)  | ![](docs/screenshots/iphone-conversation-dark.png)  |
| Working, with a queued message | ![](docs/screenshots/iphone-working-light.png)       | ![](docs/screenshots/iphone-working-dark.png)       |
| Question (choice)              | ![](docs/screenshots/iphone-question-light.png)      | ![](docs/screenshots/iphone-question-dark.png)      |
| Question (form)                | ![](docs/screenshots/iphone-question-form-light.png) | ![](docs/screenshots/iphone-question-form-dark.png) |
| New agent                      | ![](docs/screenshots/iphone-new-agent-light.png)     | ![](docs/screenshots/iphone-new-agent-dark.png)     |
| Archived                       | ![](docs/screenshots/iphone-archived-light.png)      | ![](docs/screenshots/iphone-archived-dark.png)      |
| Settings                       | ![](docs/screenshots/iphone-settings-light.png)      | ![](docs/screenshots/iphone-settings-dark.png)      |
| Connect                        | ![](docs/screenshots/iphone-connect-light.png)       | ![](docs/screenshots/iphone-connect-dark.png)       |

On iPad, the agent list is a sidebar next to the conversation:

![](docs/screenshots/ipad-agents-light.png)
![](docs/screenshots/ipad-agents-dark.png)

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
- **Conversation**: your messages as bubbles, the agent's answers as
  Markdown (headings, lists, quotes, tables, and code blocks that scroll
  sideways). Thinking is collapsed. Tool calls are one-line rows; a tap
  shows the arguments and the output. The answer streams live, and the view
  follows the end while you are at the end. The conversation shows only
  when it is loaded and placed at its end ("Loading agent…" until then).
- **Composer**: multiline text, photos (up to four, sent as JPEG), Send,
  and Stop while the agent works. While it works, Send queues a follow-up;
  touch and hold Send to steer instead. The queue shows above the
  composer; you can remove a message or resume a queue that is on hold after
  a Stop. Model and thinking-level menus, and the context use.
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
"form" for the other kinds). It is adapted from `apps/ios/scripts/fake-smith.mjs`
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
# Markdown blocks, questions, agent order, server addresses.
xcodebuild -project Smith.xcodeproj -scheme Smith \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' test

# UI flows against a fake Smith (they start agents; never use your real Smith):
# new agent → question → answer; send, queue, and stop; a notification.
TEST_RUNNER_SMITH_SERVER=http://127.0.0.1:3263 \
xcodebuild -project Smith.xcodeproj -scheme SmithUITests \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -only-testing:SmithUITests/FlowTests test
```

The UI tests skip when `TEST_RUNNER_SMITH_SERVER` is not set. Use any
simulator with iOS 26 (`xcrun simctl list devices`); the checks here ran on an
iPhone 16 Pro and an iPad Pro 11-inch (M5), both iOS 26.2.

### Screenshots

On a fresh fake Smith:

```sh
scripts/prepare-screenshots.sh http://127.0.0.1:3263      # prints TEST_RUNNER_SHOT_AGENTS=…
TEST_RUNNER_SHOT_AGENTS=… scripts/screenshots.sh http://127.0.0.1:3263 <iphone-udid> <ipad-udid>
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
- **Follow the end** only while you are at the end
  (`onScrollGeometryChange`); a "scroll to bottom" button shows otherwise.
- **Send while the agent works = follow-up**, the safe default; steer is in
  the Send button's menu (touch and hold).
- **Notifications are local** and only while the app runs (no push
  server). They fire when an agent becomes unread-done or starts to wait,
  not for the agent on screen. The app asks for permission when the agent
  list first shows.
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

## Not done

- Terminals, files, git review, pull requests, multiple machines, and
  settings beyond the server address (by design for this version).
- Subagent nesting in the list (subagents show as normal rows), project
  collapse, and project reorder.
- Loading earlier history: the server sends the newest 100 items; the app
  says how many earlier messages are on the Mac but does not fetch them
  (`/api/agent/history`).
- Model and thinking choice for a new agent (it uses the server default;
  change them in the conversation after the first message).
- Editing or reordering queued messages (remove and resume only), slash
  commands, fork, tree, and the Agent panel.
- Extension dialogs (`extension_ui_request`: confirm, select, input).
- Push notifications when the app is closed (use Smith's ntfy topic).
- Syntax highlighting in code blocks.
- Tested in the simulator only, not on a physical device.
