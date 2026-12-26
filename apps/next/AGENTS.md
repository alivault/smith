# Smith Next

`@alivault/smith-next`: Smith on Pi Roam. A plugin (`plugins/smith`), a launcher (`bin`, `lib`) and narrow patches of a private copy of Roam. `README.md` explains every part. Read the section of the part that you change first. `ROADMAP.md` says what we want, what was decided and what comes next.

## Rules

- Do not change the installed Pi Roam, the shared pnpm store, or production Smith (`apps/smith`, port 3141, `~/.smith`).
- Add to the plugin before you add a patch. A patch has one unique anchor, fails when Roam changes, and says when it can go (`lib/*-patch.mjs`).
- Keep what Roam does better. Else match production Smith: its components are in `plugins/smith/ui` and `plugins/smith/elanor`.
- No dynamic `import()` in plugin scripts, and no second copy of React or Base UI.
- Check who asks on the server, on every call. Credentials stay there.

## Check

There is no test suite, and we do not want one: no unit tests, no browser tests in the repository. Try what you changed, once, and move on.

- `pnpm check` in `apps/next` checks types and the plugin in a few seconds. Format only the files you changed: `pnpm exec vp fmt -c ../smith/vite.config.ts <files>`.
- To see a change in a real browser, write a scratch file in `/tmp` and run `node scripts/try.mjs /tmp/steps.mjs`. It starts its own server and data folder and takes seconds. Look at the picture. Do not commit the scratch file.
- Try only what the change can break. One browser is enough for most changes. Add `--webkit`, `--phone` or `--dark` when the change is about those.
- A small change of words or style needs no browser run.
- Show the owner pictures in one widget of the session, named **Screenshots**, with a page for each change. Make it once, from `scripts/screenshots.html`. After that never write it again (each write adds a version to page through): the pictures are in its state. When the page itself changes, make a new widget, copy the state and remove the old one. Make each picture a WebP (`cwebp -q 84`), then add a page with `change_state`: `["s", ["set:<ms>"], { title, at: <ms>, pictures: [{ src: "data:image/webp;base64,…", caption }] }]`. The state holds 1 MiB: delete the oldest page (`["d", ["set:<ms>"]]`) so that the ten newest stay. Then open it. A press on a picture opens Smith's lightbox: the page posts its pictures to the app (`appearance/widget-pictures.tsx`), as any widget may.
- Never try things on `~/.smith-next`.

## Branch and folder

Smith Next lives on the `next` branch, in its own checkout beside Smith's. Smith runs from the other checkout, which stays on `main`: do not work there or switch its branch.

- Commit here and push to `origin next`. The repository is public: look for private data in the diff first. That is names of machines and people, addresses, paths, sign-in links and text of real conversations.
- Never push to `main`, and never push a tag: a version tag releases Smith. Ask the owner before either.
- To take over changes of Smith: `git fetch origin && git merge origin/main`, then check. Merge, do not rebase: the branch is public.
- Task agents may use a worktree of `next`. It has no packages: run `pnpm install --frozen-lockfile` at its root.
- `pnpm next restart` loads the version of the folder it runs in. Load from the main checkout of `next`, after the merge.

## Load a change

`pnpm next restart` from the repo root loads the change into the Smith Next on port 3143. Check it first.

- It works from an agent inside Smith Next. The command itself is cut off, the server comes back, and your turn goes on by itself: look with `pnpm next status` then, do not restart again.
- Other agents that are at work are cut off too and go on after it. Look first with `pnpm next agent list`.
- When the new version does not start, the last one that did comes back. The reason is in `~/.smith-next/logs/server.log`.
- Pages that are open need a reload.
