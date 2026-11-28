# Smith for iOS

A native iOS app for [Smith](../smith), built with Expo (React Native) and
Expo Router. It connects to the Smith server on your Mac and talks to the
same HTTP API and event stream as the web app.

| Agents                                      | Conversation                                            |
| ------------------------------------------- | ------------------------------------------------------- |
| ![Agents](docs/screenshots/agents-dark.png) | ![Conversation](docs/screenshots/conversation-dark.png) |

More screenshots are in [docs/screenshots](docs/screenshots).

## What it does

- **Server**: enter the address of your Smith (for example
  `https://your-mac.tailnet.ts.net`). The app checks
  `/api/system/health`, shows the Smith version, and saves the address in
  the keychain (`expo-secure-store`).
- **Agents**: the agents of each project, in the order of the web sidebar.
  Each row shows the title, the last activity, and if the agent works,
  waits for input, or has news. Pull to refresh; the list also updates live.
  The search bar filters by title.
- **Conversation**: the messages as Markdown (code blocks, tables, lists,
  links), tool calls as one-line rows (tap for the output), thinking
  collapsed (tap to open). The answer streams live, and the list follows it
  while you are at the end. Send a message; while the agent works, Send
  queues a follow-up and the button is Stop when the field is empty.
- **New agent**: pick a project (or type a folder path on your Mac) and send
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
A prompt with "slow" streams slowly (to try Stop), and a prompt with
"think" streams a thinking block first.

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
reconnects with a back-off (and `Last-Event-ID` for the agent list). The
app opens two streams, each with its own viewer context
(`ios-<install>-list` and `ios-<install>-chat`):

- The list stream gets `agents` events with a revision for each project;
  the app fetches `/api/project-agents-indexes` for the projects that
  changed.
- The conversation stream is pinned to one agent (`/events?agent=`). It
  starts with a `state_sync` with all items, then gets
  `conversation_delta` events while the answer streams, and `state_sync`
  patches (`itemsPatch`). `src/lib/items.ts` applies them the same way as
  the server's copy (`server/src/core/client-items.ts`); when a patch does
  not fit, the app connects again for all items.

When the app comes back to the foreground, both streams connect again.

## Not done yet

- Terminals, files, git review, and the agent panel (todo, jobs, timers,
  subagents).
- Images and attachments, in messages and in the composer.
- The message queue (edit, steer, pause), slash commands, the model and
  thinking pickers, compaction, fork, and the conversation tree.
- Questions from the agent (ask_user cards) and other agent requests.
- Pins, rename, archive, and the archived agents.
- Earlier messages of long conversations (the app shows the newest part
  that the server sends).
- Settings beyond the server address, more than one machine, and
  notifications.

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
