# Smith

Smith uses the Coding app's session router, conversation and pane grid. Search (⌘K) finds agents, messages and commands. Use the filter beside Projects to see working, unread, failed or idle agents, and use the folder button to add a project. The pencil next to a project starts a session in that folder.

From the Conversation tab's **+**, open Files, Changes, Terminals, Agent, Browser, GitHub, History, Jobs, Timers, Tree or Todos. Drag a tab to a pane edge to split, or to the middle to group it. If the tabs don’t fit, use the arrows to scroll without switching views. On a phone, swipe the row beside Conversation or use the tab menu to choose any open view. The Browser previews addresses reachable from your browser, not necessarily from the machine running the session. Never enter credentials in a preview URL.

Open a file and choose **Edit** at its foot to change it. Cmd/Ctrl+S saves; Tab indents (press Escape first to leave the field with Tab). An open file follows what an agent writes. If it changes while you have unsaved changes, Smith asks which to keep. Drafts last until the page is closed. Files over 1 MB, not in UTF-8 or with mixed line endings can't be edited here. Editing needs an owner with Use on the machine.

Choose a line number (Shift for a range), or the comment button, to put a comment on those lines into your message, with their code.

Under a pull request, **Review** sends your verdict and the comments you made on lines of **Files changed** together. **Merge** merges the commit you are looking at; if someone pushed meanwhile, it stops. **…** has Check out here, which needs a folder without changes. The Git bar's **Create PR** pushes first if needed. **Write for me**, there and under Commit, drafts the text with this agent's model from the chosen changes.

**Clone agent**, in Tree, starts a new agent with this whole conversation in the same folder. Only you can see it until you share it.

**Settings → Browser** connects your own Chrome, so that you can share one tab with an agent that asks, and gives agents the cookies of sites you choose. Every agent with a browser can use those, so leave out email, banks and sign-in providers.

Open **Settings** with the gear in the sidebar. The side navigation has your own pages first, then models, instructions, tools, machines and people for Global. To change a project or an agent instead, right-click it and choose Settings, or use the switcher in the side navigation. A project shows what it inherits and what is set there. Search finds pages and single items. Search **Smith keyboard shortcuts** for your current bindings.

History shows up to 100 Git commits. GitHub shows issues, pull requests and workflow runs for GitHub.com repositories when `gh` is signed in on the session machine. Both require owner access and machine Use permission. The bar above Changes and History shows the branch and has Commit, Push, Pull and Fetch, each shown when there is something to do. It runs your own Git on that machine, with your sign-in, signing and hooks. Commit lets you choose files, or discard one after a second click. Choose the branch to switch or to create one. Pull only fast-forwards. When both sides have new commits, use a terminal or an agent to merge, or force push, which stops if the remote changed since your last fetch. Open a row to read details inside Smith or use the arrow beside it to open GitHub in a new tab. Select a PR to read reviews, check results and changed files with diff previews. Use Back to return to your place in the filtered list. Issues can be created, commented on, closed and reopened, after a confirmation. A failed write may already have completed: check before retrying.

Agents can ask you a question with `ask_user`. Reply from the session or Inbox; answers are part of the conversation, so do not send secrets. The main agent and people with Send access share a task list: `todo` reads or updates it; the Todos pane shows progress and lets you add, check or remove tasks.

Use **Settings → Notifications** to turn on browser notifications when a turn finishes. This needs a signed-in page to remain open. Opt into Web Push on a supported owner device to receive generic notifications even when Smith is closed.

When starting a local session select Worktree to isolate changes to a new branch at committed HEAD. Read-only, reviewer and researcher restrict the agent to the same offline tools. A separately configured Researcher · approved HTTPS sites profile can also fetch documentation. Builder can edit files and run unsandboxed shell commands but cannot use browser or delegation tools. Full access uses the normal tools. Open Jobs to inspect recent output and confirm a stop. Open Timers to see scheduled follow-ups and cancel future reminders. Use Branches to edit a plain-text message without overwriting the original thread; switching branches affects everyone and does not rewind files. To keep a message including its original attachments, choose Fork after message instead.

**Agent browser** shows the agent’s temporary Chrome window after you choose Show live browser. Unlike Browser, which previews your dev server, this shows the agent’s isolated profile. With owner access, **Take control** pauses the browser tool (not the agent) for up to two minutes. Click or tap, scroll or go back. Don’t share secrets. **Release** returns the page to the agent. **Discard** or reaching the time limit closes Chrome. **Legacy archive** opens an older Smith snapshot that the host owner has explicitly attached with the CLI. Continue in composer previews an old user message before inserting an unsent quote.

## Compaction

An agent summarizes old messages when its context is nearly full. To make it happen earlier, open **Settings → Agent defaults** and choose a level under **Compact at**, such as 200K tokens, or type your own (40K or more). To change it for one project or one agent only, right-click it, choose **Settings**, and press **Change here**. The line on the context meter below the message box shows where compaction starts. To compact at once, type `/compact`, with a note on what to keep if you like.

## Subagents and worktrees

**Settings → Agent defaults** also says how many subagents of an agent may run at the same time. When that many run, starting one more is refused with the reason, and the agent waits for one to finish.

A new worktree starts from your last commit, so it lacks private files that Git leaves out. Smith copies those that you name there, `.env*` to begin with, from the project's top folder. A star stands for anything. It never replaces a file that is in the worktree. Right-click a project to give it its own list.

## Usage limits

With a Claude or ChatGPT subscription, the bars beside the context meter show how much of the 5 hour and weekly limits is used. The line on a bar is how much of the time has passed, and a bar turns yellow when you use it faster than that. Press it for the reset times.

## Sound and memory

Smith plays a short chime when an agent finishes while you are in another window. Turn it off in **Settings → Notifications**. **Settings → Machines** shows the memory that Smith, its agents, terminals and browsers use on this device.
