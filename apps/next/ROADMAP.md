# Smith Next: where it stands

Read `AGENTS.md` for how to work here and `README.md` for how each part works. This file says what we want, what was decided, and what comes next. Keep it up to date: when you finish something, take it off the list in the same commit.

## Goal

Smith Next is as good as Smith, then better: every feature of Smith, its look, and Pi Roam's tabs, panes and splits. It is its own product. Smith (`apps/smith`) stays as it is and keeps running.

## Decisions

- Where Roam does something better than Smith, keep Roam's way. The archive at the bottom of the sidebar is one example.
- Everything people see is Smith's: its components, words, icons and light and dark theme. Roam's own components are replaced where they are made (`plugins/smith/elanor`), not copied screen by screen.
- Desktop first, and every screen also works on a phone, by touch.
- Agents do not read each other's conversations without being asked to.
- An import from Smith is a copy. The two never sync.
- Smith Next stays on the `next` branch until the owner makes it the next version of Smith. Then `next` goes into `main`.
- "It should work" is not enough. Try a change in a real browser, look at the picture, and say what was not tested.

## Ask the owner first

- Push anywhere but the `next` branch, push a tag, publish, release, or open a pull request. The repository is public.
- Change Smith's data or settings, move credentials, or sign in to a service.
- Write to GitHub, Linear or another service for a test. Use a local remote or a fixture.
- Turn on anything that opens the server beyond the owner's own network.

## Next

1. Search finds messages of archived agents. Roam leaves them out until they are restored (`SessionSearch` checks access to a live place). The index has their text already.
2. Projects in the owner's own order. Roam sorts them by name. Smith's order is in its `sidebar.json`, so the import could bring it too.
3. The rest of pull requests: reviewers, labels, auto-merge, and removing a merged branch.
4. Share a browser tab from the phone and from other machines. Now only on the device that Smith Next runs on.
5. Forward the ports of dev servers on other machines without a command.

## Known gaps

- Tried only with stand-ins: Linear, web push on a real phone, writes to GitHub, "Write for me", cookies from a real browser, and machines over SSH.
- Background jobs that outlive a restart work on macOS and Linux only. The Linux sandbox has less testing than the one on macOS.
- Firefox is not tested.
- The runtime is pinned to one version of Roam. An update needs a look at every patch: they stop with an error when their place in the code is gone.
- `test/phone.mjs` reproduces a browser that never answers a step back in the history. That this was the cause on a real iPhone is likely, not proven.
- Old copies of the runtime stay in `.smith-runtime` in the data folder, about 50 MB each. Nothing removes them yet.
