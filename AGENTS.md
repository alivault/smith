# Agent Instructions

Only decisions of the user that someone would undo, and traps that cost time. What a test, a type or the code shows does not belong here.

**No comments in code, ever (user).** Clear names, small functions and tests explain it.

## Work

- Format, lint and test with `vp` from `apps/smith`: `pnpm exec vp fmt|lint|test run <files>`. Format only the files that you changed.
- `pnpm check:web` for a change only in `apps/smith/src`, else `pnpm check`.
- The user works in the Smith of the main checkout. After a change of the web, run `pnpm build:web` in `apps/smith`; after a change of the server, `pnpm build`, then `pnpm start restart` from the root.
- To release, run `pnpm release <patch|minor|major>` and follow `release.yml` to the end. After a failure, `gh run rerun --failed <id>`.
- iPhone app (`apps/ios-swift`): no committed tests. Upload to TestFlight or submit to the App Store only when the user says so.
- The README shows the website's screenshots by URL: deploy the website first.

## Traps

- Never rename anything in storage: keys, files, inputs of tasks, the `session:` prefix, plugin tab IDs, kinds of documents. Old addresses of the API must keep working, because the iPhone app uses them.
- A new field of an agent summary that is not in the meta must also be in `#summaryParts` (`agents.ts`), else its change never reaches the web.
- Each opened machine stays in a hidden `Activity`: it renders but runs no effects, so take requests only in effects.
- **WebKit** styles all loaded rows of the conversation again when a sibling of it comes or goes, a custom property changes on a wrapper of the page, or a new style sheet has `@keyframes`.
- **Safari** blocks a new tab that opens after an `await`: open it first, then set its address.

## Traps of the iPhone app

- **The conversation list** (`ChatList.swift`) has only exact, measured heights. An estimate, an animated layout change, or a layout pass inside another one moves the view to a wrong place or crashes UIKit.
- **The agents list** keeps what it shows while the conversation covers it, but its selection must always be the live value: with a kept one, a tap opens nothing.
- The first view of each kind in the conversation costs up to 30 ms in SwiftUI, so `SegmentWarmUp` measures each kind once after the first open. Add new kinds there.
- Reading a `traitOverrides` value that is not set stops the app.
- The notification delegate needs the completion-handler methods: the `async` ones finish off the main thread, and UIKit stops the app.
- `WKWebView.takeSnapshot` gives a black background since the iOS 27 SDK.
- Files has its own `NavigationStack`: a push on the conversation's stack hides the tabs and leaves folders above a file.
- Never repeat a write request on your own: a worktree or a fetch can take minutes and still succeed.
