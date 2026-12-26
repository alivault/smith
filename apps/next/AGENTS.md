# Smith Next

`@alivault/smith-next`: Smith on Pi Roam. A plugin (`plugins/smith`), a launcher (`bin`, `lib`) and narrow patches of a private copy of Roam. `README.md` explains every part. Read the section of the part that you change first. `ROADMAP.md` says what we want, what was decided and what comes next.

## Rules

- Do not change the installed Pi Roam, the shared pnpm store, or production Smith (`apps/smith`, port 3141, `~/.smith`).
- Add to the plugin before you add a patch. A patch has one unique anchor, fails when Roam changes, and says when it can go (`lib/*-patch.mjs`).
- Keep what Roam does better. Else match production Smith: its components are in `plugins/smith/ui` and `plugins/smith/elanor`.
- No dynamic `import()` in plugin scripts, and no second copy of React or Base UI.
- Check who asks on the server, on every call. Credentials stay there.

## Check

Run these in `apps/next`:

- Format: `pnpm exec vp fmt -c ../smith/vite.config.ts lib bin plugins/smith test README.md`
- Types and unit tests: `pnpm check`
- Real browsers, each with its own server and data folder: `node --test test/browser.mjs`, `test/phone.mjs`, `test/jumps.mjs`, `test/settings.mjs`, `test/import.mjs`, `test/restart.mjs`, `test/own-chrome.mjs`. `SMITH_TEST_ENGINE=webkit` for Safari's engine, `SMITH_NEXT_SCREENSHOTS=/tmp/x` for pictures.
- Run long tests in the foreground with a timeout. Never test on `~/.smith-next`.

## Branch and folder

Smith Next lives on the `next` branch, in its own checkout beside Smith's. Smith runs from the other checkout, which stays on `main`: do not work there or switch its branch.

- Commit here and push to `origin next`. The repository is public: look for private data in the diff first. That is names of machines and people, addresses, paths, sign-in links and text of real conversations.
- Never push to `main`, and never push a tag: a version tag releases Smith. Ask the owner before either.
- To take over changes of Smith: `git fetch origin && git merge origin/main`, then check. Merge, do not rebase: the branch is public.
- Task agents may use a worktree of `next`. It has no packages: run `pnpm install --frozen-lockfile` at its root, and `pnpm --dir apps/chrome-extension build` for the browser test.
- `pnpm next restart` loads the version of the folder it runs in. Load from the main checkout of `next`, after the merge.

## Load a change

`pnpm next restart` from the repo root loads the change into the Smith Next on port 3143. Check it first.

- It works from an agent inside Smith Next. The command itself is cut off, the server comes back, and your turn goes on by itself: look with `pnpm next status` then, do not restart again.
- Other agents that are at work are cut off too and go on after it. Look first with `pnpm next agent list`.
- When the new version does not start, the last one that did comes back. The reason is in `~/.smith-next/logs/server.log`.
- Pages that are open need a reload.
