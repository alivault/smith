# Smith for iOS (native)

A native iPhone and iPad app for [Smith](../../README.md), built with Swift
and SwiftUI. Connect to your Smith server to work with agents, review code,
run terminals and manage GitHub and Linear work. Or choose **Try the Demo**
to explore the app without a server. See [Not done](#not-done) for current limits.

|                             | Light                                               | Dark                                               |
| --------------------------- | --------------------------------------------------- | -------------------------------------------------- |
| Agents                      | ![](docs/screenshots/iphone-agents-light.png)       | ![](docs/screenshots/iphone-agents-dark.png)       |
| Conversation                | ![](docs/screenshots/iphone-conversation-light.png) | ![](docs/screenshots/iphone-conversation-dark.png) |
| Working: Stop and the queue | ![](docs/screenshots/iphone-working-light.png)      | ![](docs/screenshots/iphone-working-dark.png)      |
| Question                    | ![](docs/screenshots/iphone-question-light.png)     | ![](docs/screenshots/iphone-question-dark.png)     |

On iPad, the agent list is a sidebar next to the conversation:

![](docs/screenshots/ipad-agents-light.png)
![](docs/screenshots/ipad-agents-dark.png)

More iPad screens are in [docs/screenshots](docs/screenshots).

## What it does

- **Connect**: enter the server address (`https://<mac>.<tailnet>.ts.net`, or
  `http://127.0.0.1:3141` in the simulator). The app checks
  `/api/system/health` and saves the address. Settings shows the server
  version and lets you change the server.
- **Demo**: Try the Demo, on the Connect screen, opens a sample Smith that
  runs in the app's memory (`Smith/Demo`), for App Review and for people
  without a server. It has three projects with six agents (one works, one
  waits for an answer), a conversation with Markdown, code, and tool rows,
  Changes with diffs and History, Files with Markdown and an image, the
  plan, and usage meters. A message streams a canned reply; the question
  takes an answer. The list title has a "Demo" label; Settings has Exit
  Demo (back to Connect). The demo saves nothing: the saved server, the
  recent servers, and push stay as they were. It has no push and no dev
  servers.
- **Machines**: with a hub that has remote machines (Smith's machines over
  SSH), the list has a heading for each machine: this Mac first, then the
  remote machines in the hub's order. Each heading has the machine's name,
  a state dot (green online, orange needs attention, gray offline or
  turned off), and folds with a tap; folded, it shows what works or waits
  there. Under it are the machine's projects and agents, as for the local
  machine. A machine that is not online shows its state or problem and no
  rows. Conversations, New Agent (with a machine picker), Archived (with a
  machine picker), and all actions go to the agent's machine.
- **Machine actions**: touch and hold a machine heading for its menu (as
  the web's machine context menu): the status, New Agent on it, Update to
  the hub's version, Connection (Reconnect, Copy SSH Target), Manage
  Machines (its page in Settings), Rename, Disable or Enable, and Remove
  (with the web's confirmation).
- **Settings, Machines** (as the Wi-Fi and Bluetooth lists): a row for
  each machine with its status dot, name, and one line (an update in
  progress, Disabled, its problem, "Update available", or its state).
  Touch and hold a row for the heading's menu (without Manage Machines);
  swipe left to Remove, right to Disable or Enable and Update. The
  toolbar has Add Machine (+) and Update All (when machines are behind
  the hub). A row opens the machine's page: a header with a large status
  symbol, the state, and the problem; Status (Version with Update and its
  progress, Connected Since, Agents, SSH Target with Copy, Data Folder);
  Actions (New Agent on it, Reconnect, Repair Connection); Settings (Name,
  Enabled); and Remove on its own. The local machine (this hub) only
  shows information and New Agent, as on the web.
- **Tailscale SSH approval**: when Tailscale SSH in check mode waits for
  an approval, the machine shows "Needs approval" (heading, rows, page,
  Settings) with a plain message, and Approve in Tailscale (opens the
  login page in Safari) with Try Again next to it: under the heading,
  first in its menu, in the row's swipe and menu, and in the page's
  header. The raw SSH lines are under Show Details. The machine goes
  online by itself after the approval. Add Machine and Repair show a
  Needs Approval card while SSH waits, and Approve with Try Again when
  nobody approved in time. A failed update with this reason has Approve
  in its alert.
- **Add Machine and Repair Connection**: Settings, Machines, Add Machine
  (also in a heading's menu) asks for the SSH target, with the online
  tailnet computers that are not machines yet, a name, and a data folder
  (Advanced). Then the hub's setup shows as a list of steps, live. Its
  questions (trust the host key, with its fingerprint; install or update
  Smith) show in the sheet. Repair Connection (a heading's menu or the
  machine's page, for sign-in, a stopped Smith, or a missing Smith)
  starts the same flow for that machine. A failed step shows the error,
  Details, Retry, and Back. A step that needs terminal input opens the
  setup terminal. The new machine shows in the list live.
- **Agents**: grouped by project in the order of the web sidebar, with a
  Pinned section, the time of the last activity, and the state (working,
  waiting for you, pending, unread). Search, pull to refresh, and live
  updates from the event stream. Swipe or touch and hold a row to pin,
  mark as read or unread, rename, or archive. Archived agents (in the More
  menu) can be restored. Reorder Projects (in the More menu and a project
  header's menu) and Move to Top change the project order, shared with
  the web. Each project shows its first 3 agents (as on
  the web), and agents that work, wait for a job, or wait for your answer,
  with their parents. When it has more, its last row is "Show All" with
  the count; it opens a page with all the agents of the project (in the
  sidebar's column on iPad), with the same rows, actions, and search. The last message under
  each row is off by default (Settings, Show Message Previews). Each
  project header has the project's favicon (else a folder), as do pinned
  rows next to the project name and the project page's large title. Tap a
  header to fold the project (or Pinned); a folded one shows a spinner
  and an orange dot with counts when its agents work or wait for you.
- **Subagents** show under their parent, one step in for each level, with a
  turn arrow, the same state dot, and the same text as a top-level row. A parent has a count
  and a chevron to open or close its subagents; a closed parent shows a
  spinner when a hidden subagent works and an orange dot when one waits for
  you. A subagent whose parent is archived shows at the top level with
  "Subagent". Search lists the matching subagents flat, with "in <parent>".
  In a conversation, a subagent shows a link to its parent above the title,
  and a parent lists its subagents first on the Agent tab.
- **Header**: Back (and the parent link) and one More button (…) with
  Search Conversation, Rename, Pin, Mark as Unread, and Archive or Restore,
  on every tab. Search Conversation finds messages and tool output in this
  session, newest first (`/api/agent/search`). Tap a result to return to
  Conversation and highlight it. For an older result, the app loads one
  page around the match. Scroll in either direction to load more.
- **Tabs**: one glass bar below the title holds all tabs, in line with
  the navigation bar's buttons; scroll it sideways. The selected tab has a
  filled capsule (a plain fill, not glass in glass). Swipe sideways on a
  page to go to the next tab: the pages lie side by side and follow the
  finger, and the capsule moves between the two tabs with them. Let go
  to land on the nearer page; a flick goes one page on; past the first
  and the last page the pages resist. A tap on a tab slides the pages
  the same way. A swipe to the right on Conversation is Back. With
  Reduce Motion the pages do not move: the swipe changes the tab when you
  let go, with a cross-fade. A page is built the first time it shows (or
  a swipe reveals it), and then keeps its scroll position while the
  conversation is open; Browser, Terminal, Preview, file tabs and Files
  inside a folder are built only while they show. The
  tabs fade out at an end of the bar where more tabs continue past it.
  The bar floats over the content (`safeAreaBar`): lists scroll under it
  and under the navigation bar, and fade there with the system's soft
  scroll edge. The first row of a list rests below the bar. Terminal,
  Browser and Preview do not go under it. With Reduce Transparency the
  system draws the bars opaque; with Increase Contrast the bar has an
  opaque fill. Conversation, Agent and
  Changes stay in place. Agent counts running jobs, timers and subagents;
  Changes counts changed files. Tap + at the end of the bar (it stays
  there while the tabs scroll) for
  Browser, Terminal, Preview, Files,
  Linear or GitHub. Tap × to close a tool or file tab.
  In a wide iPad window, selecting a tool, Agent or Changes opens it
  beside the chat, and the tab row spans both. Tap Conversation to give the chat the full width.
  There a swipe moves the pages inside the panel only; from Conversation
  it pulls the panel in from the right edge.
- **Linear**: connect a workspace and map teams or projects in Settings.
  The Linear tab lists issues. Tap an issue, the ticket in an agent's
  header, or a linked ticket in a reply to open its details and comments.
  Confirm Start Agent to open a new worktree on the mapped machine.
- **Drafts and settings**: choose a tool profile and preview the system
  prompt in New Agent. Settings for a machine include Browser (import
  cookies) and Browser Extension (pairings, shared tabs and requests).
- **Editing**: Edit on a sent message puts it in the composer and moves
  the conversation back. If you have an unsent draft, Smith asks before
  replacing its text, attachments or comments. Cancel keeps the draft and
  conversation intact. The replacement agent keeps the open view.
- **Line comments**: tap a line number in a file or diff. Add puts a
  comment in the composer without sending it. Tap the comment to edit it,
  or × to remove it. Send includes the comments with your message.
- **Show in Chat** in the image viewer returns to the message with that image.
- **Files tab** (the web's Files tab): the agent's folder on its machine.
  Folders first, then files, with Lucide icons and the Git status colors
  and letters of changed files; a folder pushes its page, a file opens a tab. Search
  Files finds files of the project by name and path. A folder's title menu
  lists the folders above it and Agent's Folder; Up goes past the agent's
  folder to the folders outside it. A file shows its text (line numbers,
  monospaced, selectable, sideways scroll), Markdown rendered (with
  Source), or an image (pinch to zoom); a binary or too large file says
  so. Its menu has Copy File, Copy Path, Share, and Edit (find and replace;
  Save checks the version: on a conflict, Overwrite or Reload). An open
  file reloads when it changes on disk (a check every 3 s with its
  version). When the agent calls `open_file`, a banner says "Agent opened
  <file>" with Open, which shows the file with its lines marked; the tool
  card has Open too. A link to a file in a message (`src/app.ts`,
  `notes.md:12`, `#L3-L5`) opens it the same way. These open a tab
  for the path or select its existing tab. Its menu has Show in Files.
- **Changes tab** (the web's Changes panel): the Git state of
  the agent's folder (its worktree), in one list. First the branch line
  (name, ↑ahead ↓behind), then the changed files ("No Changes" is one
  quiet row), then History. The changed files have the two status letters (staged green, not staged orange,
  untracked blue, conflict red, as on the web), the name with its folder
  in gray, and `+N −M`. A file opens its diff (unified or split): monospaced, line
  numbers, green and red lines, runs of unchanged lines folded behind
  "Show N lines", a sideways scroll for long lines, and Previous and Next
  File in the bar. History shows the latest 20 commits and folds (its
  header has the count and a chevron; the fold is kept for all agents).
  "Show All History" (or "Search History") pushes all of them (50 at a
  time, more at the end), with a search of Message, Code, Author, or File
  (the web's `/api/git-commits-search`; the matches are marked).
  A commit row has the author's avatar (the web's rules: the GitHub avatar of a
  noreply email or of the email, else the initials on the author's
  color), the subject, the short hash, the author, and the age. A commit
  opens its message and files, and each file its diff. Pull to refresh; a
  `git_changed` event of the folder loads it again. A folder outside Git
  says so.
- **Git actions** (the web's toolbar and menus, the same routes): swipe a
  file right to Stage or Unstage, left to Discard; touch and hold for Open
  File, Copy Path, Stage, Unstage, and Discard. A bar above the tabs has
  Commit…, Fetch, Pull and Push (when the branch is behind or ahead), Force Push
  (when it has diverged), and More: Stage All, Unstage All, Discard All,
  and Nuke Working Tree. The Commit sheet has the message, Generate (the
  server's message), Include Unstaged Changes, Commit, Commit and Push,
  and Commit and Force Push. The branch line opens the branch picker:
  search, switch to a local branch, track or switch to a remote one, and
  New Branch. A commit's menu (touch and hold, or More on its page) is the
  web's: Compare with HEAD or with the previous commit, Open on Remote,
  Copy Hash or Message, Create Branch, Checkout, Cherry-pick, Revert,
  Reset (soft, mixed, hard), and Tag. Each discard, Nuke, force push, and
  commit action with "…" asks first. A banner under the bar shows the work and the
  result (the web's toasts) with a haptic; a failure shows git's message
  in an alert.
- **GitHub tab**: issues, pull requests and Actions. Start Agent opens a
  draft for the issue in this folder; Add to Prompt inserts a reference
  into the current composer. Neither sends the prompt. Changes links to
  the branch's pull request or its creation form. Actions shows the workflow runs
  of the branch or of all branches, with their state, and Open on
  GitHub. A run shows its jobs (a failed job opens with its steps and the
  failed log), Rerun Failed Jobs, Rerun All Jobs, and Cancel Run. Visible
  pull requests and Actions refresh on `github_changed` events. Active
  checks and runs also refresh every 12 s.
- **Conversation**: your messages as bubbles, the agent's answers as
  Markdown (headings, lists, quotes, tables, and code blocks). Tables look
  as on the web: no card, a bold header over a stronger line, a thin line
  between rows, and columns that fit the width (the long ones wrap); a
  table too wide for that scrolls sideways with a soft edge. Column
  alignment (`:---:`, `---:`) and `<br>` in a cell work. The agent's
  work shows as the web's trace lines: a muted line with a chevron that
  opens it, and the open content beside a thin rail. A tool line has the
  tool's name ("Bash", "Read", "Edit"), its summary (the command or its
  description, `path:offset-end` for a read, "pattern in path" for a
  search, the file as a link), and `+N −M` for an edit. It shimmers while
  it runs and is red when it failed. Open, a shell call shows the command
  and output in a box, an edit its diff, a write or read the file with
  syntax colors, and other tools their call and output; a box is at most
  384 pt high and scrolls. Thinking is a "Thinking" line (or its title).
  While the agent works, the tool calls between two texts roll by in one
  line; a tap opens all of them. When a turn is done, everything before
  the final answer folds into one line that says what it did ("Read 1
  file, ran 6 commands") and how long it took. Questions, shown images and
  errors stay outside it. Notices from agents, jobs, watches, and timers
  are one line each. Times and chevrons are at the right edge. Open rows
  stay open while the app runs. The answer
  streams live. As on the
  web, a message you send shows at once (before the server has it) and
  moves to the top of the view in one motion (the keyboard goes away), and
  the reply grows below it into reserved room; a message sent while the
  agent works shows in the queue at once; the view does not
  follow the reply, and your own scroll stays where you put it. With
  Settings, Auto-Scroll to Latest (off by default, as on the web), the view
  follows streaming output and new messages while you are at the end (a
  sent message stays at the top until the reply fills the room below it);
  a scroll up stops it, and the end or Scroll to Bottom starts it again. As on the
  web, round buttons in one row above the composer (and the queue) jump to the first message (in one tap: it loads the first page, with a
  ring), to the previous and next message of yours or notice of another
  agent, job, or timer (they stop where a sent message does; only your
  own message moves to the top when you send it), and to the latest message (with a ring while a reply
  streams out of view). A button with nothing to do hides but keeps its
  place. Soft edges (a progressive blur) are
  under the header and behind the composer. The conversation shows only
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
- **The agent's browser** (the web's `browser-panel.tsx`): the Agent tab
  has a Browser section when the agent has pages or a handoff waits. Each
  page has its favicon, title, and host; the shown page is marked and has
  a live thumbnail (at most one frame a second). A tap opens the live
  Browser tab: the frames of `/api/browser/ws` fitted to the
  width, with pinch zoom; a tap is a click at the page's point, a drag a
  wheel scroll, and the keyboard button types text and keys (Return,
  Delete, Tab, the arrows). A bottom bar has Back, Forward, Reload, the
  pages, and the keyboard; the host is the title (a tap goes to an
  address); the menu has Copy URL, Open in Safari (public http(s) pages),
  and Close Page. A closed browser has Open Again; a remote machine that
  is not online is "View only" (no input). A handoff ("The agent needs
  you") has Open Browser in the conversation's card and in the Agent tab,
  and Done and I Can't Do It in the card and over the live view; after
  the answer the view goes back. A `browser` call in the conversation has
  Open. The stream reconnects after 1.5 s and pauses in the background.
- **Dev servers** (in the Agent tab): the dev servers that agents
  announced on the hub's machines (`GET /api/preview/forward`), this
  agent's first, with the port, the project and machine, and the job.
  The stopped ones fold under one row, "N not running" (closed at first;
  VoiceOver: "3 servers not running, collapsed"). A
  tap opens the Preview: a web view on `http://localhost:<port>` of the
  iPhone, which the app forwards through the hub to the server, so
  cookies and OAuth callbacks bound to localhost work. Its toolbar has
  the address, Back, Forward, Reload, the forwarded port (⇄), and Open in
  Safari, Copy URL, and Reload from Tailscale (the hub's preview
  listener). The list loads again on each `preview_available` and every
  5 s while the tab shows.
- **Agent tab** (the Agent panel): the second tab of the conversation,
  on iPhone and iPad. It includes the tool profile, instructions, available
  scratch outputs, subagents (tap to open), the plan (todo; you can edit it, as
  on the web: the status menu on an item's icon, swipe left for Done
  and Delete, a context menu with Edit Text…, Add Item at the end, and Clear
  Done in the header), jobs (tap for the
  live output, which follows the end; swipe or Stop), and timers and
  watches (swipe to cancel, with a confirmation). It updates live (`agent_extensions` events).
  A tap on a section's header folds it (the chevron turns); a folded
  header keeps its summary ("1 running", "0 of 2 done"), and a folded
  Background Jobs shows a spinner and "Agent waiting" while the agent
  waits on a job. The choice is kept for each section, for all agents.
- **Terminal tool lines** show the job's name, not its ID: "terminal
  read · engine builder (:7481)", and for a wait "Waiting for engine
  builder (:7481) until ready · 4m 52s left" (counted down each second),
  then "Waited for … · matched" (or input wanted, exited, timed out,
  stopped). Open, the call keeps the raw ID. Tap the name to open the
  job in Terminal (another agent's job opens that agent first). On the
  Agent tab, the job that the agent waits on
  has a tinted row, a spinner, and an "Agent waiting" badge (VoiceOver
  hint: what ends the wait) until the wait ends; a wait on another
  agent's job gets its own row ("A job of agent s298").
- **Composer**, like the Claude app: one Liquid Glass container, always
  in full, with the attached images, the multiline text ("Reply to
  Smith…"), and a toolbar row with "+", the model button, and Send. "+" opens the
  attach panel, as in Messages: a sheet with a live camera tile (the full
  camera on a tap) and the latest 30 photos (tap to select, numbered;
  "Add 2 Photos"), All Photos (the system picker), Files, and Paste
  Image. Without access to Photos, it says so with Open Settings; with
  limited access, a Manage tile. Right of "+", a gray capsule in the
  same face (height, fill) has the model and the effort ("Opus 5.5
  Medium", the effort faded; the model name truncates first, and at the
  accessibility text sizes the effort goes). It opens the Model sheet, with the effort levels of the
  model at the top, the checked model, and up to five other recent choices
  for this server and machine. Open a provider to browse its models, newest
  first in each family, or search all providers by name or ID). The usage is the
  first item of the Agent tab: small bars with a percent for the context window and, when the provider
  reports them, the 5h and weekly usage (a mark shows the compaction
  point, or how much of the window passed). A tap on the usage opens a
  sheet with the numbers: context tokens and percent, the compaction
  point, compactions, and each usage window with its reset time. It
  reloads the provider usage when the sheet opens, when a turn ends, and
  when the model's provider changes. While the agent works,
  Send makes room for three round buttons, as on the web: Follow-up
  (after the turn), Steer (into this turn), both off without text, and a
  red Stop. While a question waits, Send answers it. The keyboard
  is the normal one (with QuickType suggestions and autocorrection) and
  goes away with a drag down on the conversation or a tap on it.
- **Steer and queue**: above the composer, one line shows the count and
  the next message. A tap opens the queue drawer, with a Steer and a
  Follow-up section as on the web. Touch and hold a message and drag it to
  reorder, also into the other section (an empty section has a drop
  target). Swipe right for Steer Now (or Move to Follow-up), left to
  remove; tap to edit. After a Stop the queue is paused: the line and the
  drawer have Resume, and the drawer has Clear. While the agent waits for
  an answer, Answer sends the first waiting message as the answer (Smith
  with the `queue-answer` feature). Notices of other agents, jobs, watches, and timers show
  with their icon and are not editable; in the conversation they are
  compact cards. The queue follows the server live, also when the web
  changes it.
- **Buttons above the composer**, in the row of the jump buttons, only
  when there is something: the open question when it is out of view (a tap
  scrolls to it), the subagents with the number that works (a tap opens
  the list: first who works or waits, then the newest finished ones), and
  what the agent waits for. The row's room is always there, so the text
  does not move.
- **Image paste**: paste images from Photos, Safari, screenshots, or any
  app with the Paste menu or ⌘V; they become attachments (up to 8), not
  text. A paste of text works as usual.
- **Questions** (`ask_user`): choice, multi, confirm, text, and form cards,
  with "Other answer" when the agent allows it. A tap on a choice only
  chooses; Send sends. Options and questions can have pictures: two tall
  ones beside each other, wide ones below each other. A tap enlarges one,
  a swipe shows the next, and Choose picks it there. An answered choice or
  multi question (answered in the app or on the web) keeps its options,
  done, as on the web: the chosen ones checked, the others dimmed, and a
  typed answer as one more checked row. Other answers show in a "Your
  answer" box.
- **New agent**: pick a machine and a project (or type a folder on it),
  and write the first message in the conversation's composer: "+" for
  images, the model and effort button, and Send, which starts the agent
  with that model and effort.
- **Push notifications** from the hub (APNs), also when the app is
  closed: an agent finished its turn or asks a question. A tap opens the
  agent (also at a cold launch). While the app is open, a banner shows
  unless that agent's conversation is on screen. Settings, Notifications:
  Allow Notifications (asks for permission; when denied, Turn On in
  Settings), Sound (Smile, the default; Default (iOS); None: a tap plays
  it), the status ("Registered with mac.tailnet.ts.net ·
  Development"), the hub's APNs key ("Ready (key …)", or how to set it),
  the hub's "Notify When" settings, Send Test Notification with its
  result, and the hub's iOS devices (swipe to remove). A hub without
  `apns-push` gets local notifications while the app runs, as before.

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

| Argument                                          | Effect                                                                                                               |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `-server <url>`                                   | Use this server (skips Connect).                                                                                     |
| `-demo YES`                                       | Open the demo (skips Connect).                                                                                       |
| `-hideDemoBadge YES`                              | Hide the demo's "Demo" label (for the store screenshots).                                                            |
| `-openAgent smith:s18`                            | Open this agent.                                                                                                     |
| `-openSheet new\|archived\|settings`              | Open a sheet.                                                                                                        |
| `-noNotificationPrompt YES`                       | Do not ask for notifications.                                                                                        |
| `-openPanel YES`                                  | Open the Agent tab.                                                                                                  |
| `-openTab changes\|history\|files\|agent\|github` | Open that tab (`history` scrolls Changes to History). Also accepts `browser`, `terminal`, `linear` and `preview`.    |
| `-smith.autoScroll YES`                           | Turn on Auto-Scroll to Latest.                                                                                       |
| `-autoTabs YES`                                   | Go through the tabs twice, 2.5 s apart.                                                                              |
| `-logPager YES`                                   | Print the Agent page's frames and the list's margins at each display frame.                                          |
| `-revealJob <id>`                                 | After 3 s, do what a tap on the job's name in a terminal line does.                                                  |
| `-openAttach YES`                                 | After 2 s, open the attach panel of the opened agent's composer.                                                     |
| `-openDevServer <port>`                           | With `-openTab agent`, open the Preview of that dev server.                                                          |
| `-logCamera YES`                                  | Print the camera tile's steps (access, session, first frame) to the console.                                         |
| `-historyDelay <seconds>`                         | Hold back each earlier page.                                                                                         |
| `-openRows all\|work`                             | Open all rows, or the steps of finished turns.                                                                       |
| `-keyboardCycle YES\|fast`                        | Show and hide the keyboard.                                                                                          |
| `-editLast YES`                                   | Edit your last message.                                                                                              |
| `-openQueue YES`                                  | Open the queue drawer.                                                                                               |
| `-autoJump first,next,latest`                     | Tap the jump buttons in turn.                                                                                        |
| `-fakeUsage YES`                                  | Show 5h and weekly usage.                                                                                            |
| `-prefill <text>`                                 | Put this text in the composer.                                                                                       |
| `-openImage <n>`                                  | Open the n-th image full screen.                                                                                     |
| `-seedRecents <url,url>`                          | Remember these servers.                                                                                              |
| `-fakeDevices YES`                                | Sample tailnet devices (`empty`: only the hub has Smith).                                                            |
| `-openChangeServer YES`                           | With `-openSheet settings`: open Change Server.                                                                      |
| `-logPlacement YES`                               | Log the scroll geometry at opens and checks after them to `Documents/placement.log`.                                 |
| `-logJumps YES`                                   | Log each scroll change for 4 s after a jump to `Documents/jumps.log` (place, error).                                 |
| `-openCycle <path,path>`                          | Open the agents in turn, with a step in each (Agent tab, keyboard, send, scroll up) .                                |
| `-openCycle list:<n>`                             | The same with the first n agents of the list (checks on a real hub).                                                 |
| `-openRounds <n>`                                 | The rounds of `-openCycle` (default 4).                                                                              |
| `-openSteps none\|<step,step>`                    | The steps of `-openCycle` (`none`: only opens; leave out `send` on a real hub).                                      |
| `-debugShrink <pt>`                               | Extra height above the end, taken away after the open (a late shrink).                                               |
| `-debugBarGrow <pt>`                              | The bottom bar grows by this after the open.                                                                         |
| `-debugKick YES`                                  | Put the view 1500 pt below the end after the open.                                                                   |
| `-logKeyboard YES`                                | Log each frame of the keyboard's motion (the keyboard, the composer, the end of the list) to `Documents/engine.log`. |
| `-perf YES`                                       | Count and time the streaming work; log a summary (category `perf`) when a reply ends.                                |
| `-browserReadOnly YES`                            | The agent's browser is view only (as for a machine that is not online).                                              |
| `-autoSend <text>`                                | Send this text after 6 s.                                                                                            |
| `-noTopEdge YES`                                  | No soft edge under the top bar.                                                                                      |
| `-openUsage YES`                                  | Open the usage sheet (with `-openTab agent`).                                                                        |
| `-openModels YES`                                 | Open the model sheet.                                                                                                |
| `-openProject <folder>`                           | Open a project's Show All page.                                                                                      |
| `-openMachine m_…`                                | The machine of `-openAgent` and `-openProject` (default: the local one).                                             |
| `-settingsPath machines,machine:m_…`              | With `-openSheet settings`: open these pages of Settings (also `notifications`).                                     |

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
"form" for the other kinds; it asks again in a later turn). "pictures 2
tall" asks with 1 to 4 pictures ("wide", "tall", or "missing"), "mixed 3"
writes texts with tool calls between them, and "20 fast steps" makes only
tool calls. It has two
models, Claude Opus 5.5 and Claude Sonnet 5 (shown as Opus 5.5 and Sonnet 5). "code samples" answers with a code block in
each language. "say: <text>" answers with that text (for
links in a message). "endless" streams for about 10 minutes (to open an agent
while it streams), and "long" streams the answer 100 times (about 2,000
lines) as fast as it can (to measure with `-perf YES`). "call <tool> {json}" (several with ";;") calls those tools;
`$JOB` in the JSON is the job that the turn's `job_start` started, so
`call job_start {"command":"…","name":"builder"};; call terminal
{"action":"wait","id":"$JOB","pattern":"ready","timeout_ms":120000}`
makes a running wait. It is adapted from `apps/ios/scripts/fake-smith.mjs`
on the `ios-app` branch, without its fake GitHub.

`smith-demo` is a Git repository with a bare remote
(`<root>/remotes/smith-demo.git`): `main` is 1 commit ahead and 1 behind
`origin/main` (so Push fails, Pull fails as it is not a fast-forward, and
Force Push works), and `feature/loud` is on both sides. To make the
branch behind again (for Pull), commit in `<root>/remotes/other-clone` and
push it.

The seed also makes "Tool tour": one finished call of each tool that the
web draws in its own way, some failed (`scripts/fake-tools.mjs`). Smith's
tools today make only some of these calls, so the script writes a Pi
session file with the results in the tools' recorded shapes, and `smith
import-pi` imports it before Smith starts. With `--root` (no new seed),
import it by hand while that Smith is stopped:
`node -e "import('./apps/ios-swift/scripts/fake-tools.mjs').then(m => m.writeToolTour('<root>/pi-sessions', '<root>/projects/smith-demo'))"`,
then `node apps/smith/bin/smith.mjs import-pi --data-dir <root>/data --source-dir <root>/pi-sessions`.

To try machines, start two fake Smiths and the fake hub in front of them:

```sh
node apps/ios-swift/scripts/fake-smith.mjs --port 3270
node apps/ios-swift/scripts/fake-smith.mjs --port 3271
node apps/ios-swift/scripts/fake-hub.mjs --port 3269 --local 3270 --remote 3271
```

The hub on 3269 lists `local`, `m_fake01` "asahi" (the Smith on 3271,
online, through `/m/m_fake01/`) and `m_fake02` "server" (Smith stopped,
on 3.2.3).
`POST /fake/machine?id=m_fake01&state=offline` changes a state live. It
also answers the machine actions, updates (about 4 s, with steps), the
setup jobs of Add Machine and Repair, and `/api/tailscale/devices`; its
header lists the cases. It also fakes the hub's APNs routes; with
`--simctl <simulator UDID>`, Send Test Notification and `POST
/fake/push?agent=s2&tag=done-s2` push to that simulator with `xcrun simctl
push` (never real APNs). `POST /fake/browser?agent=s2&tabs=2` gives a
fake agent a browser (drawn PNG pages; `&handoff=<text>`, `&closed=1`,
`&userTab=1`, `&fileChooser=1`, `&clear=1`), and `GET /fake/browser/log`
lists the inputs that the app sent. `POST /fake/slow-prompt?ms=25000`
holds the next prompt back (a Send that times out). For a real browser,
ask an agent of the fake Smith `call browser {"action":"open","url":"…"}`
(twice: the first call loads the tool); the fake Smith runs real Chrome.

### Run it on an iPhone or iPad

Quick loop: with the iPhone paired (USB or the same network),
`scripts/run-iphone.sh` builds the working tree (no commit needed),
installs it, and starts it. The build folder stays, so after a small change
it takes about 5 s (Debug); `scripts/run-iphone.sh release` makes a Release
build. Set `SMITH_IOS_DEVICE` (UDID) and `SMITH_IOS_TEAM` when the defaults
do not fit.

TestFlight (away from the Mac's network): `scripts/testflight.sh` archives
a Release build of the working tree and uploads it with the Apple account
that is signed in to Xcode (Settings, Accounts). The build number is the
time (`yyyyMMddHHmm`), set for that build only. The app has the privacy
manifest (`PrivacyInfo.xcprivacy`: user defaults, CA92.1) and
`ITSAppUsesNonExemptEncryption = NO`, so the build needs no export
compliance answer.

App Store: the marketing version is in `project.yml` (`MARKETING_VERSION`,
now 1.0); `testflight.sh` sets the build number. The listing text, the
privacy answers, and the review notes are in `docs/app-store.md`. Take the
store screenshots in the demo: an iPhone 6.9" simulator (1320 × 2868) and a
13" iPad, light, with `xcrun simctl status_bar <udid> override --time 9:41
--batteryLevel 100 --batteryState discharging --cellularBars 4 --wifiBars 3`.

In Xcode:

1. Open `Smith.xcodeproj` in Xcode. In the Smith target, Signing &
   Capabilities, pick your team (and change the bundle ID
   `net.aliabbas.smith.native` if Xcode says it is taken).
2. Pick your device and Run.
3. The device must reach your Mac. With Tailscale on both, expose Smith with
   `tailscale serve --bg 3141` on the Mac and enter
   `https://<mac>.<tailnet>.ts.net` in the app.

## Tests

There are no automated tests: the app is tried by hand on the iPhone
(`scripts/run-iphone.sh`, or TestFlight). A fake Smith
(`scripts/fake-smith.mjs`) gives agents to try it against.

### Screenshots

On a fake Smith (fresh, or one that ran before):

```sh
scripts/prepare-screenshots.sh http://127.0.0.1:3263      # prints SHOT_AGENTS=…
SHOT_AGENTS=… scripts/screenshots.sh http://127.0.0.1:3263 <iphone-udid> <ipad-udid>
```

`screenshots.sh` builds the app, opens each screen with launch arguments
(`-openAgent`, `-appearance light|dark`), and takes it with `simctl`, on
both simulators at the same time. It writes
`docs/screenshots/<device>-<screen>-<mode>.png`, made smaller (1400 px)
and compressed with `pngquant`. Screens that need taps (the composer with
text, a scrolled view) are not in it.

## Layout

```
project.yml              XcodeGen spec (target Smith)
Smith/
  SmithApp.swift         the app: Connect, or the main view
  Model/                 API types (Codable), JSONValue, the conversation
                         reducer (ConversationState), Markdown blocks, Question
  Networking/            SmithClient (URLSession, async/await), EventStream (SSE)
  Demo/                  the built-in demo: DemoServer (a URLProtocol for
                         demo.smith.invalid, the state, the canned turns),
                         DemoContent (projects, agents, files, commits)
  Stores/                @Observable stores: AppModel (server, and the
                         machine lists: MachinesStore), AgentsStore (list),
                         ConversationStore (one agent), BrowserSession
                         (the agent's browser stream), Notifier
  Support/Format.swift   relative times, paths, agent order
  Support/AppDefaults.swift  the defaults of a server's list state and the
                         settings (the demo has its own domain)
  Support/Perf.swift     debug counters of the streaming work (-perf YES)
  Support/Icons.swift    the icons: each use and its Lucide symbol
  Assets.xcassets/Lucide the Lucide symbols (scripts/lucide-symbols.mjs)
  Resources/Diagrams/    the web's Mermaid and Vega builds and the page that
                         draws with them (scripts/diagram-libs.mjs)
  Views/                 SwiftUI views; ToolRenderers.swift: how each tool
                         call draws (the web's renderer registry)
  Views/ConversationTabs.swift  the tab strip, open tabs and Preview picker
  Views/LinearPane.swift  hub issues, issue detail and Start Agent
  Views/LinearReferences.swift  team keys and links in conversation Markdown
  Views/ChatList.swift   the conversation list: a UICollectionView with exact
                         heights, one row per block of a turn, one owner of
                         the offset (docs/list-rebuild.md)
  Views/ListDebug.swift  the list's debug log and probes (-logEngine YES)
scripts/                 fake Smith and its tool tour, simulator run,
                         screenshots, Lucide symbols, diagram libraries
NOTICE                   third-party licenses (Lucide, Mermaid, Vega)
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
- **Machines.** `GET /api/machines` and `/api/machines/events` on the hub
  list the machines. A client names its machine (`SmithClient.machine`):
  a remote machine's requests and streams go to `/m/<id>/...`, except the
  hub's own data (`/api/machines`, `/api/push/`, `/api/highlight`,
  `/api/preview/`), as `machineApiUrl` on the web.
- All streams connect again with a back-off, and at once when the app
  comes back to the foreground.

## Decisions

- **Agent identity and navigation identity are separate.** Editing changes
  the selected agent and the targets of Git and GitHub actions. Keep the
  same navigation stack, chat and composer. Lock the draft folder and
  machine during the first send. Register the project on the draft's
  machine, not whichever machine the list happens to show.
- **Use the hub for Linear, not the agent's machine.** An issue can start
  an agent on another machine. Open the machine and path from the response.
  Apply `/api/linear/keys` to parsed Markdown, outside the shared cache.
  Existing links and inline code stay intact. A tap opens issue details
  instead of the web's hover card. Open in Linear still opens the URL.

- **One destination per action.** Job links, the Agent tab and a job's
  focus request all select that job in Terminal. The Open Files That Agents
  Open preference selects a file tab instead of showing the Open banner.
  More and the management slash commands use the same confirmation sheets.
  Drafts support `/login`, `/logout`, `/show-tools`, `/hide-tools`,
  `/show-thinking` and `/hide-thinking` before the agent starts. A draft
  can move unsent input to an empty draft of another folder on the same
  machine, never across machines.

- **One strip, one conversation** (`Views/ConversationView.swift` and
  `Views/ConversationTabs.swift`). The chat stays mounted when a tool is
  selected. In a regular detail column at least 680 pt wide it takes 54%
  of the width; otherwise the tool covers it and it accepts no taps or
  accessibility focus. The sidebar and window size determine the space
  available, not the device model. Diffs, commits and subagents
  push above the strip. Files has its own folder and search stack.
  - The saved tab order belongs to the server, machine and agent. It
    contains tool names and file paths, not file contents, sessions or
    live connections. A fresh demo clears its own defaults.
  - Opening an agent starts on Conversation, including a notification
    for the current agent. Reopening a file selects its tab. A new
    request for the same path can highlight different lines.

- **A cell's new height waits for the next turn of the main queue**
  (`ChatController.reported`, `Views/ChatList.swift`). A cell reports its
  height from its SwiftUI layout, which runs inside UIKit's layout of the
  collection view. A layout pass there (reconfigure, invalidate,
  `layoutIfNeeded`) changed and freed cells that the outer layout still
  walked: build 202612182030 crashed in `layoutSublayersOfLayer` while
  `fill()` laid out a conversation that had just opened. With a sizer
  skewed by 40 pt (so that every cell differs from it, as content that the
  sizer measures wrong would), the Release build crashed the same way in 2
  of 3 stress runs, with Zombies on a freed cell
  `UIHostingContentView<SegmentCell>`. Now the height is kept at once, and
  one pass for all the reports of a frame runs after that layout. A pass
  asked for inside another does not nest: it runs after it (with a reload
  of the items, if it had item changes). With the fix, 0 of 3 runs crashed.

- **Git actions use the web's routes and rules** (`Stores/GitChanges.swift`,
  `Views/GitActionViews.swift`, `Views/GitHubTab.swift`). Each write
  (`git-stage`, `git-discard`, `git-commit`, `git-push`, `git-fetch`, `git-pull`,
  `git-checkout`, `git-commit-action`) goes through `GitChanges.run`, which
  marks it busy, shows the banner, and loads the status, files, and
  history again. Fetch checks for new commits even when the branch looks
  up to date and shows the server's message. The bar shows Pull when
  behind, Push when ahead, Force Push when both. Differences: a discard of
  one file or of all asks first (the web asks only for Nuke), because a
  swipe is easy to do by mistake; the alerts name the action ("Failed to
  revert commit", not the web's "Failed to Reverted commit"); the Compare
  page lists the files, and each opens the lazy diff (a whole patch drawn
  at once is slow). The demo has only Actions. The GitHub menu item shows
  when `/api/gh-repo` says the repository is on GitHub. The demo answers
  all these routes (`Demo/DemoGit.swift`), and the fake Smith's
  `smith-demo` has a bare remote with a diverged `main` to test them.

- **Videos and audio files play in the system player**
  (`Views/MediaPlayer.swift`). For a video or audio file, the server's
  `/api/files/read` answers `media` (no text); the file page then shows
  `AVPlayerViewController` with its controls, full screen and AirPlay,
  and Picture in Picture on a device (the simulator does not support
  it; the `audio` background mode in `Info.plist` lets it, and a sound,
  play on outside the app). A file link in a message opens the same
  page. It plays from `/api/files/raw` with the file's version, through
  `/m/<id>/` for a remote machine. The route answers Range requests with
  206, which AVFoundation needs; it does not send HEAD, and Smith has no
  app token, so the URL needs no header. It starts to play as soon as
  it is ready, with the `.playback` audio session (so it plays with the
  Ring/Silent switch on silent), as in other video apps; the web's viewer
  waits for Play. Back stops it, except in Picture in Picture. A file
  that AVFoundation cannot play (WebM, Ogg, a damaged file) shows why
  ("This video format cannot play on iPhone", or "This video cannot
  play" for a format that plays) with Share, which downloads the file
  for the share sheet (another app, Save to Files). More, Share does the
  same for a file that plays. In the simulator, a video is ready to play
  in 0.04 to 0.3 s and a WAV in 0.8 s, from the fake Smith.

- **Each tool call reads as on the web** (`Model/ToolSummaries.swift`):
  the summaries of the web's renderers, ported function by function
  (the same type checks, empty parts dropped, numbers written as
  JavaScript writes them), for `agents`, `schedule`, `watch`, `notify`,
  the git, GitHub, test, LSP, scratchpad, job, browser and preview
  tools, `todo` and `open_file`. All 59 rows of the fake tool tour read
  the same in the app (VoiceOver labels) as on the web (the headers'
  text). A tool with a web renderer and no images of its own does not
  show the result's images in its header, as on the web.

- **Diagrams and charts are drawn by the web's own libraries, in one
  hidden web view, to images** (`Views/Diagrams.swift`,
  `Resources/Diagrams/diagrams.html`). The `show` tool's Mermaid diagrams
  and Vega-Lite charts, and closed ```mermaid blocks in messages (with
  the web's Diagram/Code switch), look as on the web because they are
  the same code: Mermaid 12.2.0, Vega 6.4.0, Vega-Lite 6.5.0 and
  vega-embed 7.3.0, copied from `apps/smith/node_modules` by
  `scripts/diagram-libs.mjs` (run it again when the web updates them;
  the files are committed, so the app builds without Node). The page
  draws into a canvas and returns a PNG (a snapshot of the web view is
  black with the iOS 27 SDK, see `SVGSnapshot`); the list's cells show
  plain images, so no web view lives in the list. A tap opens the
  diagram full screen to zoom. Costs: the app is 6.3 MB larger (1.9 MB
  compressed; Mermaid is 5.5 MB of it). Mermaid loads with the first
  Mermaid diagram. In the simulator, the web view and Vega load in 3.1 to
  4.0 s the first time, then a diagram takes 30 to 300 ms. The web view
  goes away 60 s after the last diagram. The images are kept on disk
  (Caches), and the list starts to draw a conversation's diagrams, the
  last first, when it builds its rows, so a diagram seen before has its
  height when the list measures it (1,604.7 pt measured, 1,604.4 drawn);
  a new one changes its row's height one time, through the list's rule.
  The other kinds of `show`: a table that sorts by a column, HTML in a
  384 pt web view (scripts run, no storage, links go to Safari), Markdown,
  an image, and a patch (`PatchView`: each file with its counts and line
  numbers; the web also marks the changed words).

- **Tool results with images show them as the web does**: each image at
  its own shape, at most 256 pt high, with a border (before: 96 pt
  squares). The sizes of loaded images are kept in Caches, so on a new
  launch an image keeps its final place while it loads.

- **The web's dev tool bodies:** `run_tests` (the counts as badges, the
  runner and the time, the command, each failure in a red box),
  `gh_checks` (each check with its state, "details" to its page),
  `git_diff` (the patch, and Open Changes), the browser and preview
  image results, and `use_user_tab` (the request for a tab of your
  Chrome: Share a Tab tells how, Deny answers).

- **Tool calls have one table of renderers** (`Views/ToolRenderers.swift`,
  as the web's `tool-renderers/registry.tsx`): for each tool name, an
  optional card (the whole row, always open; nil draws the default row),
  body, summary, summary view, label, and whether the row shows the
  result's images. `ToolCallView` and `ToolRow` read it; no other view
  picks a tool by name. The default bodies of bash, edit, write and read
  are in it too. The web's renderers that iOS has: `ask_user`,
  `spawn_subagent`, `open_file`, `browser`, `terminal`, `todo` (the plan
  in the body: emerald done, amber active, red blocked) and `job_start`
  (summary "id · command"; an interactive job that runs is a sky card
  with its output and a field that types into the job through
  `POST /api/terminal/:id/input`; the web shows a live xterm there, the
  app the job's plain-text log, read each second, in a box of a fixed
  height).

- **A box of tool output knows its height in the first layout pass**
  (`CappedBox`, `CappedHeight`): the layout asks the scroll view for its
  content's height at the row's width and caps it at 384 pt. Before, the
  height was state that the first layout set, so a row that opened before
  it showed (a remembered open row) measured short and then grew (1,051
  pt measured, 3,057 pt drawn in the tool tour).

- **A subagent call is the web's card** (`Views/SubagentToolRow.swift`,
  as `subagents.tsx`): muted "Subagent", the title, a chevron, the live
  status, and an outlined Open button; under it, open by default as on
  the web, the goal (three lines with a rule at the left; all of it on a
  tap), the worktree's branch, and a refused spawn's error. The chevron
  folds them. The status is the Agent
  panel's list of subagents, which the server sends again on each
  change, so it is live: nothing while the subagent works ("Subagent"
  shimmers), a dot in the accent color when it has answered, the
  question icon when it waits for an answer, the hourglass when it waits
  on a job. Open pushes the subagent's conversation over this one, so
  Back returns to the same place (the web selects the agent instead). At
  accessibility text sizes the header takes the full width and the
  status and Open go to a second line, so the title is not cut.

- **The conversation list is a `UICollectionView` with exact heights**
  (`Views/ChatList.swift`; the full story, the matrix, and the numbers
  are in `docs/list-rebuild.md`). The lazy stack placed the view on
  estimated heights, and a set of timed loops put it back; on a heavy
  conversation, 12 of 12 opens ended in the middle of a long reply, and
  the jumps were cuts. Now:
  - each block of a turn is a row ("segment"): your message, "Worked
    for", each tool line, parts of 600 characters of an answer, a giant
    code block in parts of 40 lines and a giant table in parts of 25 rows,
    the footer;
  - a segment is laid out only when it is measured (a sizer with the
    cell's view, rounded to pixels), so the layout has no estimate; the
    last 2.5 screens are measured before the first frame (14–21 ms on the
    iPhone, Release), the rest in slices of 6 ms per frame;
  - one rule sets the offset after every change, in one place: keep the
    end, keep a sent message under the bar, or keep the first visible
    segment where it is. UIKit never animates the offset (that animation
    had moved the view for 0.3 s to an old place, over ours);
  - the jumps, Latest, First, Send, and the status-bar tap are one glide
    to a target read on each frame (0.0 pt error); a jump of more than 3
    screens goes at once to 2 screens before its target, then glides;
  - Back from a pushed page keeps the place: the conversation keeps its
    store and its list (before, Back loaded the whole conversation again);
  - while a reply streams, the list updates at most every 100 ms, and new
    segments go in without rebuilding the cells on screen.
    The old lazy stack, its guards and loops (`placeAtEnd`, `guardTheRows`,
    `ScrollTracker`, `ScrollViewHandle`, the cover of far jumps), and the
    prototype engines are deleted.

- **The list moves with the keyboard.** The keyboard's insets come inside
  UIKit's keyboard animation block; the conversation sets them, and the
  rule's offset (at the end: keep the end), inside that block, so the
  text rides up and down with the composer in the same motion (0.0 pt of
  difference on every frame in the simulator; before, a snap). Every
  other change of the offset stays unanimated, as phase 1 needs (UIKit's
  own animated adjustment ran against us). A scroll that the system asks
  for outside our passes (VoiceOver, a focused field) animates as UIKit
  does. Details: `docs/list-rebuild.md`, "The keyboard's motion".

- **The spinner is the web's** (`Views/SmithSpinner.swift`, as
  `components/ui/spinner.tsx`): Lucide's `loader-circle` (an arc of 288°,
  round caps, a 2 pt stroke on a 24 pt box) in the accent color, one turn
  a second, linear; 12, 14, 16 pt (the web's sizes, for the system's mini,
  small, and regular indicators) and 24 pt for a page's loader, all scaled
  with Dynamic Type. White on a filled button and on the image viewer,
  muted in a disabled button. With Reduce Motion it does not turn;
  VoiceOver reads "Loading" or the place's label. The turn is a Core
  Animation rotation with its phase from the clock, so no SwiftUI body
  runs per frame, and a cell that is reused or measured again does not
  start it again. The jump buttons' spinner is the same icon 2 pt larger
  than the button with a 1.5 stroke, as on the web. The system keeps
  pull to refresh.

- **The conversation list's soft edges come from UIKit's
  `UIScrollEdgeEffect`.** The list is a `UICollectionView` in a
  `UIViewRepresentable`. `scrollEdgeEffectStyle(.soft, for: .all)` on it
  does nothing (tried: the edges stay hard), so its edges kept UIKit's
  `.automatic` style, which UIKit draws here as the hard edge: a cut with
  a line under the navigation bar and above the jump buttons. The system
  already knew the bars (the navigation bar, and the `safeAreaBar` with the
  jump buttons and the composer): setting `topEdgeEffect.style` and
  `bottomEdgeEffect.style` to `.soft` was enough. No gradient or mask of
  our own. With Reduce Transparency or Increase Contrast, the system
  draws the edge solid, as for the old list. The view ignores the safe
  area only at the top and bottom: SwiftUI places it inside the iPad's
  sidebar and the Dynamic Island in landscape, as the old scroll view's
  content (before, the rows went under the iPad's sidebar).

- **Tables as on the web** (`MarkdownTable.swift`, Tailwind Typography
  `prose-sm`). A custom `Layout` (`TableLayout`) does the browser's
  automatic table layout, simplified: each column has a natural width (its
  widest cell on one line) and a least width (its longest word, at least
  64 pt). When the natural widths fit, they grow to the full width, by
  their size. Else a short column (at most a third of the width) keeps its
  width, and the long columns share the rest and wrap. When even the least
  widths do not fit, `ViewThatFits` picks a sideways scroller (columns up
  to 260 pt) with a soft edge on the side that has more. `Grid` cannot
  wrap a column this way. While a table streams, the widths only grow
  (the layout cache keeps them for the same header and text size), so the
  columns do not move about on each token. VoiceOver reads a row with its
  headers ("PR: #1536. What it does: …"), with the cells' links. The
  parser reads column alignment, `\|` and pipes in code spans, and `<br>`;
  each row gets the header's number of cells, as in GFM. Inline code in
  a cell stays plain monospaced, as elsewhere in the app (the web gives it
  a chip). No "Copy Table": the answer's text is selectable and has no
  long-press menu, and a menu on the table would block the selection.

- **The jumps go in two steps, as Telegram's do** (`ConversationView.jump`).
  Before, Previous and Next used UIKit's animated scroll (a fixed 0.3 s for
  any distance) to a place from the lazy stack's estimates; a row that was
  never measured had no animation at all (a cut of 40,000 pt over the
  fake "long" reply, in one frame), and a settle loop (360 ms, then up to
  20 × 50 ms) corrected the place with more scrolls (a visible 38 pt snap
  after the cut). Now a near row (in the lazy stack, within about a
  screen) gets one spring (the Send glide, 0.38 s, no bounce) to its
  place. A far row first comes into the lazy stack under a picture of
  the view (`ScrollViewHandle.cover`); the view goes one screen short of
  the row, on the side you come from; the picture fades away (0.12 s);
  and the same spring goes the last screen, over measured rows. Jump to
  First Message does the same to the top (its place is 0, whatever the
  rows on the way measure), after the first page loads. A tap during a
  jump goes on from that jump's target; your drag ends it. The stops (and
  so the buttons) do not change during a jump. One short glide remains
  for a row that moved by less than 80 pt after it landed (an image that
  loads); there is no settle loop. With Reduce Motion, straight to the
  place. Jump to Latest from far away (it scrolled over the estimates:
  14 to 48 cuts and turns in about 1–3 s, measured with `-logJumps YES`,
  which writes `Documents/jumps.log`) now does the same with the last row:
  it comes into the lazy stack by its ID under the picture, the end's
  place comes from that row's real frame (not from the content's height,
  which is an estimate), and the glide goes the last screen. Near the
  end, it is one glide as before.
- **Later: the conversation on `UICollectionView`** (planned after the
  App Store release; not started). The SwiftUI `LazyVStack` in a
  `ScrollView` does not give the app its rows' real heights before they
  build, nor a stable way to keep a row in place while others above it
  change. Most of the scroll code exists to work around that: the settle
  and hold loops (`HeldRow`, the open placement's retries), the room
  below the end (`reserve`) and its anchors, the guard that brings the view
  back to the rows after a lazy row measured smaller, and the two-step
  jumps. A `UICollectionView` with a compositional list layout and a
  diffable data source would replace them: self-sizing cells with
  cached heights (`preferredLayoutAttributesFitting`), `scrollToItem`
  and exact `layoutAttributesForItem` frames, content-offset
  adjustment for inserts above (`targetContentOffset` and an invalidation
  context), and a footer or `contentInset` for the room below a sent
  message. The rows (`ConversationRowView`) would stay SwiftUI, in
  `UIHostingConfiguration` cells. Risks: the height of a streaming
  markdown row changes about 10 times a second (each change must
  invalidate only that cell, without a jump), hosting cells cost more
  memory per row, text selection and context menus inside cells need
  checks, and the keyboard and safe-area behavior that SwiftUI gives now
  must be done by hand. Rough plan: (1) a collection view behind a
  launch argument, read-only rows, open at the end; (2) streaming
  updates and inserts above (history pages) with the place kept; (3) Send
  to the top with the room, the jumps, Scroll to Bottom; (4) the
  keyboard, Dynamic Type, VoiceOver, iPad; (5) the same placement and
  jump tests as now (`-logPlacement`, `-logJumps`), then remove the
  workarounds.

- **The Model sheet's effort pills are as tall as the composer's
  controls** (`ComposerView.controlHeight`, 36 pt, scaled with Dynamic
  Type relative to the body in both places), with 44 pt tap areas. Their
  widths follow the text, and the row scrolls sideways; when the sheet
  opens, and after a tap on a pill cut at the edge, the selected level
  scrolls into view whole.

- **Send shows the message at once and moves it in one spring, as
  Messages does.** Before, the bubble came with the server's stream (one
  round trip: 0.6 s on the fake server's slow prompt, 6 frames on a fast
  one) and the scroll went in steps (0.06, 0.35, 0.35, 0.4, 0.4 s) that
  corrected each other while the keyboard went down. Now:
  - **Optimistic row** (`ConversationState.addOptimistic`, as the web's
    `addOptimisticUserMessage`): Send adds a user item with the key
    `pending:<request ID>` in the frame of the tap. The server does not
    echo the request ID on its item, so the server's next user item with
    the same text and number of images, after the item that was last at
    Send, takes the row's key (`adoptedKeys`, as the web's
    `committedOptimisticUserItem` keeps the render key): the same row, no
    flicker, no second move. A failed Send removes the row and puts the
    text back. A Send while the agent works goes to the queue at once
    (`optimisticPending`, `optimistic:<ID>`, as the web's
    `addOptimisticPendingMessage`), until the server's queue has it. A new
    agent's first message is not optimistic: the New Agent sheet closes
    after the POST.
  - **One motion** (`ConversationView.anchor`): in the same update, the
    room below the end grows (more than enough, so the keyboard's going
    does not pull the content down), and one SwiftUI spring (0.38 s, no
    bounce; none with Reduce Motion) goes to the row's place. The new row
    takes the room's place, so its top is the room's top now (`endTop`);
    measured equal to the row's real frame. One layout pass later, the
    real frame corrects the target only when it differs. The scroll
    position kept the bottom edge (after Scroll to Bottom and at open),
    which pulled the view down to the new bottom when the room grew: the
    spring's point replaces it. A UIKit animation of the offset did not
    work: SwiftUI applied its scroll position after it. When all rests,
    the room shrinks to what the row needs, below the view.
  - **Measured** (iPhone 18 Pro simulator, 60 fps recordings): the bubble
    is in the same frame as the cleared composer in every case; one
    motion, about 0.26 s of travel plus the spring's tail (0.35 s to rest),
    with no reversal, at the end of a long and a short conversation, with
    the keyboard up or down (also on iPad), and on a 3 s slow prompt (the
    server's item at 3 s changes nothing on screen).

- **The agent's browser streams from `/api/browser/ws`, as the web's
  panel** (`Model/Browser.swift`, `Stores/BrowserSession.swift`,
  `Views/BrowserViews.swift`). The events and inputs are the server's
  (`services/browser-view.ts`): `state` and JPEG `frame` events; `mouse`
  (down and up for a click), `wheel`, `text`, `key`, `navigate`, `back`,
  `forward`, `reload`, `switch_tab`, `close_tab`, `start`. Frames decode
  off the main thread. A tap maps from the fitted frame to the page's
  size; at 1× a one-finger drag is a wheel scroll, zoomed it pans. The
  keyboard is a hidden `UIKeyInput` (text, Return, Delete) with an
  accessory bar (Tab, the arrows, Done). The Agent tab's row, the
  handoff card, and a `browser` call's Open all set the store's
  `browserRequest`, and the conversation pushes the live view. View only
  follows the web's `useMachineReadOnly` (a remote machine that is not
  online); the web has no lock while the agent works, so neither has the
  app. A handoff counts as waiting while the server lists its question
  (after a reload the call is not marked running). The page of a row is
  shown only when the browser is open and has it (a closed browser
  answered "No tab"). Checked with the fake hub's browser (a tap at the
  page's (1100, 150) arrived as (1100, 150); typing, Return, Delete, Tab;
  Back, Forward, Reload, a page switch; the handoff's Done; view only
  sends nothing) and with real Chrome of the fake Smith (frames, the
  handoff, Done).

- **Fixes from a code audit** (all checked in the simulator first):
  - **The app owns the machine lists.** `AppModel` makes the
    `MachinesStore` with the client and stops it (its streams, its
    notifications, `Notifier.onOpen`) at Change Server, Disconnect, and
    Exit Demo. Before, `MainView` made it, its `onChange` closure held it
    (a retain cycle), and nothing stopped it: the old server's streams ran
    for the life of the process. Checked: the open sockets to the old
    server go to 0 within 2 s of Disconnect. Disconnect also unregisters
    the push.
  - **A pushed page keeps the conversation's stream.** `WindowProbe`
    reports "out" only when its own page left the navigation stack, not
    when a page (a diff, a file, a job's output, the browser) covers it.
    Before, the stream stopped 1 s after a push, and a job's output never
    ended. A probe on the `NavigationStack` did not help: SwiftUI puts its
    background into the root page too.
  - **Streaming cost.** A reply of 2,000 lines (`long`, `-perf YES`):
    the Markdown parse went from 3,648 ms to 64 ms, the inline parses from
    20,877 to 36, and the app's CPU from 13.5 to about 10 s. The parse is
    cached (whole texts) and incremental (a memo of the text up to its last
    blank line outside a fence); the inline parse is cached by block; the
    first character is tested before the regular expressions; each block
    is an `Equatable` view; user bubbles get `streaming` as a value. A
    check of 2,660 streamed prefixes gave the same blocks as a full parse.
    The server already sends about 10 deltas a second, so a batch per
    frame would change nothing. The rest (74% of the main thread for this
    reply) is SwiftUI's layout of the one long row; splitting a streaming
    message into lazy rows would cut it, and is not done.
  - **A code block that streams is colored when it rests** for 0.3 s, in
    a child task, not once per token in detached tasks.
  - **A retried Send runs once.** A Send that failed keeps its
    `clientRequestId`, and a second Send of the same text and images uses
    it again: the server deduplicates it (checked with a prompt held back
    25 s by the fake hub: one message).
  - **An agent the server does not have shows "Agent Not Found"**, not
    "Loading agent…" for ever: the server answers with its draft
    (`draft: true`), and the store stops there.
  - **The demo writes its own defaults** (`AppDefaults`, also as
    `defaultAppStorage`), and the open subagents are kept per server.
  - **Smaller:** hit areas of at least 44 pt, the streams restart only
    after the background (not after Control Center), a lock for the
    demo's state, the image cache counts decoded bytes, debug launch
    arguments only in Debug builds.

- **The keyboard moves the conversation by the system's own means.** A tap
  that hid the keyboard at the end made a faded copy of the rows fly up.
  Frames with slow animations showed what moved: the lazy stack's rows.
  The cause was a hand-made keyboard follow (`ScrollViewHandle`, from
  `keyboardWillChangeFrameNotification`): it forced SwiftUI's layout pass,
  removed the scroll view's animations, and animated UIKit's
  `contentOffset` in a `UIView.animate` block. The model offset jumped to
  the end at once, so the lazy stack laid out its rows there, while the
  screen still showed the old place inside SwiftUI's keyboard
  transaction. Now nothing tracks the keyboard by hand. The keyboard
  changes the scroll view's bottom inset (the composer is a `safeAreaBar`),
  not its container size, so `defaultScrollAnchor(_:for: .sizeChanges)`
  does not apply (tried: no change). When the keyboard goes down, the
  scroll view pulls the offset in by itself. When it comes up and the
  view keeps to the end, `onScrollGeometryChange` sees the inset grow and
  scrolls to the end marker with SwiftUI (`scrollTo`, a 0.35 s critically
  damped spring; none with Reduce Motion), which lays out the rows at
  each frame. The notification observer (never removed), the follow
  closures, the tracker's mirrors, and the hold after Send are gone. After
  Send the rows now slide down with the keyboard, and then the message
  glides to the top. Checked by recording at 10× slow animations: a tap,
  an interactive drag into the keyboard, Auto-Scroll on, a short
  conversation, a streaming reply, Reduce Motion, Send, and iPad.

- **The demo is a server in the app, behind URLSession.** `DemoServer` is
  a `URLProtocol` for the reserved host `demo.smith.invalid`, in the
  sessions of `SmithClient` and `EventStream` and (registered) the shared
  session for images. It answers the same routes and events as Smith, so no
  view or store has a demo path. The exceptions: the list's "Demo" label,
  Settings (Exit Demo instead of Change Server), and `PushManager.start`,
  which must not unregister from a real hub when the demo opens.
  - The state lives on one serial queue. A change sends a full
    `state_sync` (not deltas) to the agent's streams, and an `agents` event
    with new project revisions to the list.
  - A message streams a canned reply (two words each 90 ms), after a short
    `read` tool row. An answer closes the question and streams a reply.
    Stop ends the turn. The first message of a draft makes a new agent.
  - Diffs come from the old and new texts (`DemoDiff`: one hunk).
- **The APNs environment comes from the provisioning profile, not from
  the build configuration.** A direct install (Debug or Release) has a
  development profile, so its token is a development token; TestFlight and
  the App Store have no `embedded.mobileprovision`, and Xcode's App Store
  export signs with `aps-environment` production. `PushManager.environment`
  reads the profile, so each build tells the hub the right APNs host.

- **Auto-Scroll to Latest follows by the end marker**, not by a bottom
  scroll anchor: the size-change anchor stays `.top` (a changing anchor
  made the lazy stack lay out again and again). When the end marker moves
  down and you are at the end (`stickToEnd`, no scroll of yours, no held
  row), `follow()` moves the UIKit scroll view to the end in a short
  ease-out glide that starts from the current place (at once with Reduce
  Motion), so lines in quick succession make one movement. A sent message
  stays at the top as with the setting off (as the web's scroller does);
  once the reply fills the room below it, the view follows.

- **Files navigation:** `ProjectFiles.path` holds folders and search.
  Selecting a file from either sends a request to the tab strip.
  - The project's folders come from the file paths of `/api/files/tree`
    (Git aware); the folders outside it from `/api/files/list`, one at a
    time. A folder outside that is the agent's folder, or in it, shows as
    the project's.
  - Search is a pushed page with `.searchable`: in a tab of the
    conversation, `.searchable` does not show (the navigation bar is the
    conversation's).
  - `open_file` does not switch tabs: a banner offers Open. A relative
    path from a folder that is not the agent's folder now opens as an
    absolute path, as on the web. Each call opens once (`callId`).
  - The Git colors come from the Changes data (`/api/git-changes`), which
    the Files tab loads too.

- **One Changes tab, not Diffs and History**, as the web's Changes panel:
  the files on top and History below, in one list. "No Changes" is a quiet
  row, not a full-screen empty state, so History stays in view; "Not a
  Git Repository" keeps its full empty state. History shows the latest 20
  commits (of the first page of 50), and "Show All History" pushes the
  paged list. Its fold is `@AppStorage`, for all agents. The icon is
  Lucide `diff` (as the web's Changes tab). `-openTab history`
  opens Changes and scrolls to the last file row, so History's header
  shows under it (a `List` scrolls to rows, not to section headers).

- **The app forwards dev servers to its own localhost**, as `smith
  forward` (`server/src/forward/cli.ts`). `LocalForwarder` listens on
  `127.0.0.1` and `::1` with `NWListener` while the Preview tab shows
  and the app is in the foreground. Each connection opens a WebSocket to
  the hub (`/api/preview/tunnel?machine=&port=`,
  `services/preview-tunnel.ts`) and the bytes go both ways unchanged.
  Each side reads its next chunk only after the other side took the last
  one (backpressure).
  - Authentication is the web's: the hub trusts its network. The request
    has no Origin header and the hub's Host, so `Security.check` passes.
  - The page loads at `http://localhost:<port>`, so its origin is the
    same as on the machine. The web view uses the default (persistent)
    data store, so logins stay. ATS already allows local networking.
  - A busy port on the iPhone takes the next free one, with a note that
    a login bound to the first port may fail.
  - The listener closes when the sheet closes and when the app goes to
    the background, and opens again on return.
  - "Open in Safari" and "Copy URL" use the hub's preview listener
    (`POST /api/preview/open`, as the web's `previewUrl`): its Tailscale
    Serve HTTPS URL, else the hub's host on that port. When the hub
    refuses the tunnel, or the page does not load through it, the sheet
    loads that URL, with a note; "Load from localhost" tries again.
  - Not done: job rows do not link to their dev server, and the iframe
    page script of `smith forward` (`preview-frames.ts`) is not needed:
    the web view has its own Back and Forward.

- **Lucide icons, not SF Symbols**, so the app matches the web
  (`lucide-react`). Each icon is a custom symbol in
  `Assets.xcassets/Lucide`, so it works as an SF Symbol does: tint,
  Dynamic Type, the text baseline, menus, swipe actions, and the tab bar.
  - `Support/Icons.swift` is the one table: each use has a name
    (`Icon.diffs`, `Icon.waitingForYou`) and the Lucide icon that the web
    shows for the same thing. Call sites use `Image(icon:)`,
    `Label(_:icon:)`, `Button(_:icon:role:action:)`, `Menu(_:icon:)`, and
    `ContentUnavailableView(_:icon:description:)`.
  - `scripts/lucide-symbols.mjs` makes the symbol sets from the names in
    that table (run it again after you add one). It reads the icon font of
    `lucide-static` (pinned; ISC, see `NOTICE`): the font has each icon as
    filled outlines, which a symbol needs, so no stroke-to-fill tool is
    needed. A symbol template was practical, so there is no PDF fallback.
  - Size and weight: the 24 px box is as tall as a symbol at the text
    size, centered on the cap height, and the margins are at the ink, as an
    SF Symbol's. Lucide's 2 px stroke is close to an SF Symbol at the
    regular weight; there is one design for all weights. `<name>.fill`
    fills an icon (the composer's Stop square, as the web's `fill-current`).
  - System glyphs stay native: the navigation bar's Back chevron, list
    disclosure chevrons, the close and confirm glyphs that iOS 26 draws for
    `role: .cancel` toolbar buttons, the search field, the share sheet, the
    photo picker, text-selection menus, and the keyboard. Progress stays a
    `ProgressView`.

- **A choice question keeps its rows when you answer.** The waiting and
  the answered state draw the same `ChoiceRow`: a radio for one choice, a
  checkbox for several, as the web's Questionnaire and `AnsweredChoices`.
  While it waits, the rows are buttons with empty indicators; a tap fills
  one (one choice sends at once, several send with Send). After the
  answer, the chosen rows stay filled and the others dim. Only the "Other
  answer" field and Send go, so the rows do not move. VoiceOver reads
  "selected" or "not selected" in both states.

- **The app follows `ui_show`** (`smith open`, the `sidebar` tool's
  `show`; `docs/sidebar-protocol.md`). The event comes on the hub's
  window stream, `/api/machines/events`, which `MachinesStore` already
  reads, and each `id` is followed once.
  - With `agentId`, the app opens `smith:<agentId>` on `machineId` as a
    tap in the list does (`MainView.open`), so it starts on Conversation.
  - With only `project`, it goes back to the list. The list unfolds that
    machine and project, scrolls the project's header to the top, and
    tints it for 1.6 s, as the web's sidebar does.
  - Test it with the fake hub: `POST /fake/show?machine=local&agent=s2`
    (or `&project=<folder>`, `&id=` to send an ID again).

- **The view never stays off its rows** (the "blank until I scroll up"
  bug, again after `ef1b784`).
  - **Cause:** after the open was placed, a scroll by ID still ran when
    the bottom bar grew. The jump row comes in just after the open, and a
    queue line, an error, or a longer message also grow the bar. That
    `scrollTo(endID)` goes to the lazy stack's _estimated_ end, which can
    be far from the rows. The careful placement had already ended, so
    nothing put the view back. A shrink of the bar or of a row after the
    open could also leave the view below the end.
  - **Evidence** (Release timing on the iPhone, `-openCycle list:25` on
    the real hub, GETs only): in 19 opens of 17 agents, a subagent ended
    at the top of its rows after the jump row came in (UIKit offset 408 at
    placement, then -97), and one agent ended 264 pt below its end after
    the bottom inset went from 499 to 235 pt. The fake Smith did not show
    it in 140 opens (warm, cold, mid-turn, after the end of a turn, after
    the background, tab switches, the keyboard).
  - **Fix:** a growing bar goes to the end by the end marker's frame
    (`settleAtEnd`), as the open does, not by ID. And a guard runs at each
    change of the scroll geometry: when the view shows no row, or is more
    than 40 pt below the end of the rows, for half a second, with no
    scroll of yours, no jump, no held page, and no sent message at the
    top, it goes back to the end (or only back to the rows, if you had
    scrolled away from the end).
  - **Checked:** `-debugKick` (the view 1500 pt below the end): before,
    blank at 0.3, 1, and 2 s in 4 of 4 opens; after, blank only at 0.3 s
    and on the rows from 1 s, 4 of 4. The full `-openCycle` (Agent tab,
    keyboard, send with the message at the top, scroll up) and the jump
    buttons: no guard and no blank in 60 opens. On the iPhone, 11 opens
    before and 11 after, all on the rows.

- **New Agent uses the conversation's composer, on the server's draft.**
  The sheet makes the draft of the chosen folder (`POST /api/agent/new`
  in its own viewer context) and runs a `ConversationStore` on it
  (`agentPath` is the draft key `draft:<folder>`): its requests go by
  `agentKey`, and its stream (`/events?agentKey=`) gives the draft's
  `state_sync` with the model, the effort, its levels, and the models. So
  `ComposerView` is the same, with "+", the model button, and the model
  sheet. A model or an effort goes to the draft (`POST /api/model` and
  `/api/thinking` with no agent, as the web's draft does), and Send posts
  `/api/prompt` with `draftCwd` and `thinkingLevel`, as the web's first
  prompt; the server makes the agent with the draft's model. The answer
  names the new agent, and the sheet opens it.
  - **Defaults as on the web:** a new draft has the server's default model
    and effort (the settings default). The server keeps no "last used"
    model for drafts, and neither does the web. A new folder makes a new
    draft, and the app sets the model and effort chosen in the one before
    on it, so a choice stays while the sheet is open. The typed message
    stays too.

- **Changes comes after Agent.** It loads the branch
  line when the conversation opens (for the count on the tab), and the
  files and the history only when the tab shows. While it shows, it asks
  for the branch line each minute, as the web does: the server watches a
  folder only while a client asks about it. A `git_changed` event whose
  `cwd` (or repository root) is the agent's folder loads again what has
  shown, 300 ms later, so a burst loads once.
  - **Line counts come from each file's patch.** `/api/git-changes` has no
    counts for the work tree (only commit files have them, from
    `--numstat`), so the app counts the `+` and `−` lines of
    `/api/git-diff` for the first 100 files, four at a time.
  - **A work-tree diff comes from the whole old and new text**
    (`/api/git-review`, as the web's review), diffed on the device
    (`CollectionDifference` by line), so each fold opens with its lines. A
    file over 1 MB, and a commit's file, use the patch; there a fold shows
    "N unchanged lines" and does not open.
  - **One lazy stack that scrolls both ways**, not a `List`: every row has
    the width of the longest line (measured in the monospaced font), so
    the backgrounds go to the same edge and a long line scrolls sideways
    with the others. A line shows at most 2,000 characters.

- **A confirmation sits on the view it is about.** iOS 26 shows a
  `confirmationDialog` as a popover with an arrow to the view that has
  the modifier. Remove from List was one dialog on the whole list, with
  the project in shared state, so its arrow pointed at another project.
  Now each project header has its own (in `HeaderActions`, with its
  VoiceOver actions), and a machine's Remove asks on the view where you
  chose it: `MachineRemoveAnchor` around the agents list's machine
  heading, a row of Settings → Machines, and the machine page's Remove
  button. Inside the anchor, Remove asks there; the confirmed removal and
  the other commands still run in `MachineActionHost` (its own dialog is
  left for a Remove outside an anchor).
  - **Checked** with a temporary XCUITest on the fake hub (two
    machines): the first, a middle, and the last project; the asahi
    heading; the machine page's Remove; a swipe on the Machines list. Each
    arrow pointed at its view, and a confirmed Remove from List took the
    project out of the server's list.

- **You can reorder projects, shared with the web.** The order is the
  `projects` list of the machine's shared sidebar state, as the web's
  drag (`reorderSidebarProjects`): the app sends the whole list with its
  client ID (`POST /api/sidebar-state`, the call of Remove from List), and
  a change on the web comes in live (`sidebar_state`).
  - **Reorder Projects** is a sheet: the shown projects (icon, name, and
    folder) in a List in edit mode with drag handles, Cancel and Done.
    From the More menu it has a section for each online machine with more
    than one project (a project cannot change machines); from a project
    header's menu, only that machine. Done saves; Cancel drops the
    change. VoiceOver: each row reads "2 of 5" and has Move Up, Move Down,
    and Move to Top actions.
  - **Move to Top** in a project header's menu saves at once. The first
    project does not have it.
  - The list changes at once; a failed send puts the old order back.
    Without the shared list (an older server), there is no order to save,
    so the items do not show.
  - **Checked** with a temporary XCUITest on the fake Smith (three
    projects): Move to Top, a drag in the sheet and Done, a drag and
    Cancel (no change), and a relaunch. After each step the server's
    `sidebar-state` and the order of the headers matched. A change from
    another client showed at once.

- **Claude's narration shows as plain reply text** (as on the web). On
  Claude Opus and Sonnet 5.5, the prose between tool calls comes as
  thinking blocks marked as narration; the server sends them as
  `{type: "text", narration: true}` under the thinking block's
  `blockKey`. While it streams, a `replaceBlock` turns the thinking block
  into text with the same key: the reducer replaces a block by its key
  whatever its type (`place`), and the next `appendBlock` keeps the flag.
  A faint "· summarized" label was tried and dropped (on the web too):
  narration looks exactly like other text. Checked with a temporary unit
  test of the web's parity steps (thinking, replace, append: one text
  block, narration, "Here are the steps. More.").

- **The tab pages follow the finger** (`TabPager`, `PagerSlot`,
  `TabSwipe`). Before, a swipe changed the tab when it ended, and the new
  page pushed in while the old one faded.
  - **How:** the pages lie side by side in the order of the tabs. The
    pager has one number, the position in pages (1.5 is half way from
    the second page to the third). Each page has an offset of its
    distance from the position; a page a whole page away is hidden. The
    selection capsule of the bar lies between the frames of the two
    tabs at the same position (the frames come from an anchor
    preference; `matchedGeometryEffect` is gone).
  - **Why our own pan and not a paging `ScrollView`:** `TabSwipe` already
    gives way to the edge Back swipe, to sideways scrollers (code,
    tables, diffs, a file), to the row swipe actions, and to the live
    browser, a terminal and a web page, and it sends a swipe to the
    right on Conversation to Back. A paging scroll view takes all of
    these pans itself. `TabSwipe` now reports the pan while it moves; its
    rules did not change.
  - **No work per frame in the conversation:** only `PagerSlot` (one
    small modifier per page) and the capsule read the position
    (Observation), so a frame of a drag moves layers; it does not build
    `ConversationView`, the chat list or a page again. No frame and no
    identity changes during a drag.
  - **The slide is a spring on a display link**, not a SwiftUI animation
    (no bounce, about a third of a second, it starts at the finger's
    speed). A touch in the middle of a slide takes the pages where they
    are; a SwiftUI animation would jump to its end there.
    `CADisableMinimumFrameDurationOnPhone` is set in `Info.plist`, so the
    display link runs at 120 Hz on a ProMotion iPhone.
  - **Pages are lazy and stay:** a page is built when it is first
    selected, or when a drag first reveals it (it then loads as a
    selected page does). It stays built while the conversation is open.
    Closing a tab takes its page down.
  - **Pages that do not stay** (`staysBuilt`): Browser, Terminal and
    Preview, so no hidden stream or web view runs; each keeps its state
    outside its view and connects again. And a file tab, and Files inside
    a folder: a built page puts its title and buttons in the
    conversation's navigation bar also while it is hidden (nested
    `NavigationStack`), and SwiftUI has no way to hold them back. So when
    a drag reveals such a page, the navigation bar changes to it at once.
  - **Fixed list margins on the pages** (`pageMargins()`): a list takes
    its side margins from its host's edges, so a page that is off its
    place laid its rows out wider, and text wrapped in another way in
    the middle of a drag. The Agent list had this fix already; now the
    lists of Changes, Files, GitHub, Linear and Preview have it too.
  - **Wide layout (iPad):** the chat stays on the left and does not move.
    The pages move inside the panel. Between Conversation and the first
    page the panel moves over the chat, and the chat gets its new width
    when the tab changes (with an animation), not during the drag: a new
    width for each frame would lay the chat out for each frame.
  - **A tab that was never opened is empty** while a tap on a far tab
    slides past it.
  - **Checked** in the simulator (iPhone 17, iPad Pro 13-inch) with slow
    drags recorded as video: both pages show in the middle of a drag
    (Conversation and Agent, Agent and Changes, Changes and Files); a
    short drag goes back; a flick changes the page; a tap on a far tab;
    the last tab resists; a swipe to the right on Conversation is the
    interactive Back; the edge swipe; a code block still scrolls
    sideways; Discard still shows on a swipe of a changed file; the chat
    keeps its reading position; the keyboard goes away when a drag lands
    on another tab; closing tabs; the tabs of an agent come back after a
    relaunch; dark and light; Reduce Motion; the split on the iPad.

- **Conversation and Agent are tabs again, in our own pager** (after the
  drawer; see the last item). The two pages
  sit side by side and move with an offset (`Pager`, with its own drag
  state, so a drag does not build the conversation again). Both stay
  alive, so each keeps its scroll position; an agent opens on
  Conversation. Above them floats a switcher like Photos → Memories: a
  Liquid Glass capsule (`glassEffect(.regular, in: .capsule)`) with a
  tinted glass pill (`.regular.tint(…).interactive()`), and a count
  badge on Agent when jobs, timers, or subagents run ("Agent, 2 running"
  to VoiceOver; the segments are buttons with an action).
  - **The swipe** is a UIKit pan (`UIGestureRecognizerRepresentable`). It
    begins only when the drag is mostly sideways and toward the other
    page. It does not begin in a sideways scroll view that can still
    scroll that way (a code block). The navigation pans (the edge swipe,
    and iOS 26's swipe from anywhere) wait for it to fail. So on
    Conversation a swipe to the right is Back, and on Agent it shows the
    conversation.
  - **The switcher takes its own drag** (`highPriorityGesture`,
    `DragGesture(minimumDistance: 0)`). The pill follows the finger,
    clamped to the bar, and lands on the nearest segment with a spring.
    It gives a selection haptic when it crosses a segment. A tap selects.
    The pages move only when the selection changes.
  - **The soft edge:** each page has a clear `safeAreaBar` of the
    switcher's height, so the page's own scroll view goes under the
    navigation bar and the switcher with the system soft edge.
  - **Tried first:**
    - A `TabView` with `.page` style. Its own scroll view stopped the pages
      at the navigation bar, and their scroll views drew no soft edge
      (screenshots with and without `-noTopEdge` were the same, pixel for
      pixel). When the pager's own edge effect was on, it blurred the
      composer.
    - A segmented `Picker` in `ToolbarItem(placement: .subtitle)`. It sat
      in the row of the buttons and pushed the title up. UIKit's
      navigation bar palette has no public API.
    - The system segmented `Picker` again (`0fcde46`, reverted), over the
      pages where our switcher is, on a glass capsule. It worked there,
      but you found it worse: no count badge (only "Agent · 2"), no
      drag of the pill, and text that keeps one size with Dynamic Type.
  - **Other changes:** the More menu lost the Agent Panel item, the
    Subagents submenu, and its dot. The detail column is a
    `NavigationStack`, so a job's output is pushed on iPad too.
  - **Checked** with a temporary XCUITest:
    - vertical scrolling;
    - swipes both ways (no swipe past the ends);
    - segment taps, and dragging the pill both ways;
    - a fast drag to the right on the bar, which does not go Back;
    - the same scroll position after a round trip;
    - a drag in a code block;
    - the edge swipe;
    - a job push, and back.

    The soft edge was checked with the top band of screenshots with and
    without `-noTopEdge`: they differ, while the middle band is the same.

  - **No width jump at the switch:** the Agent list has fixed side
    margins (`.contentMargins`, 20 pt plus its safe area). By default a
    list takes its margins from its host's edges (UIKit's
    `preservesSuperviewLayoutMargins`): the pager moves the page, so off
    screen its rows were laid out wider (a header 290 pt wide, inset 28)
    and, as the page landed, laid out again to 278 pt at inset 40, in the
    switch's spring: on every switch, on the iPhone. Found with
    `-logPager` and `-autoTabs` on the device (the simulator's 30 fps
    recordings did not show it). Each page also gets the pager's width;
    the pager measures the space it is offered (measured from the pages,
    it kept the portrait width after a rotation).
  - **The drawer, tried and dropped** (`142855e` to `e1cb267`, reverted):
    a header button with a badge opened the Agent panel as a sheet
    (medium and large, a tap outside closed it, no pull to refresh). You
    found the tabs better. Kept from that time: jump to a job (it opens
    the Agent tab), `-revealJob`, and the jump buttons in the bar of the
    Conversation tab only.

- **The jump buttons are one row in the bottom bar, above the composer
  and the queue**, not a column over the conversation.
  - **Why:** the column (an overlay at the right edge) covered the right
    side of messages and question cards, and a card's Send button. In the
    bar (`safeAreaBar`), the conversation's bottom inset grows by the row,
    so the end and the cards stop above it.
  - **Layout:** first and previous at the leading edge, next and latest at
    the trailing edge, 38 pt glass circles with 44 pt targets, 8 pt apart.
    A button with nothing to do hides but keeps its place, so a button
    does not move under your finger when another one comes (all four at
    the trailing edge left a gap at the end, where only the up buttons
    show). The row goes away only when no button applies (a short
    conversation), with a fade.
  - **The end stays the end:** the bar's measured height includes the row,
    so a bar that grows keeps the view at the end, the keyboard follows
    to the right place, and the room below a sent message (`reserve`)
    counts from the visible height between the bars. A bar that gets
    smaller pulls the offset in by itself.
  - **Checked:** the long conversation at the end (first and previous),
    in the middle (all four), after Jump to Latest, with the keyboard, with
    a queued message while streaming, a sent message at the top, light and
    dark.

- **You can edit the agent's plan, as on the web** (`todo.tsx`,
  `POST /api/agent/todo`).
  - **Controls:** the status icon is a menu of the four states (the
    web's labels: To do, In progress, Done, Blocked; a checkmark on the
    current one). A long press gives the same states, Edit Text… (an
    alert with the title and the note; the server takes both), and
    Delete. Swipe left for Delete and Done (or Mark Not Done); a swipe
    to the right shows the conversation (the tabs).
    "Add Item" is the last row; Return adds the item and keeps the field
    ready for the next. "Clear Done" is in the Plan header while items
    are done.
  - **At once, then the server's list:** the change shows before the
    answer (the server's rules: one active item at a time), and the
    answer's `items` replace it; live events follow. A failure puts the
    list back and shows "Could Not Change the Plan".
  - **The agent is not told:** the server only changes the list (the web
    does the same); the agent sees it at its next `todo` call.
  - **VoiceOver:** a row reads its text, note, and status, with actions
    for each other status, Edit Text, and Delete; the icon reads "Status:
    To do".

- **The long-press preview of your message is the whole bubble**, built
  with the bubble's measured width, all its lines, its shape, and at most
  480 pt high (a longer one shows its top), so the menu stays on screen.
  The old `preview:` bubble had no width, so the system gave it one line,
  cut short and squashed. The system's own lift (no `preview:`) kept the
  size, but a long bubble ran under the menu.

- **"+" opens an attach panel (a sheet), not a menu**, and the composer's
  glass is interactive again (its press effect).
  - **Why:** the interactive glass (`.glassEffect(.regular.interactive())`)
    took the touches in its area also under an open menu, which opens up
    over the composer: Photo Library and Camera ran 0 of 6 times, Files
    (above the composer) 6 of 6; with plain glass, 18 of 18. Plain glass
    lost the press effect you wanted, so the menu went instead: a sheet
    is above the composer.
  - **Multi-select with "Add n Photos"**, as in Messages: you can take
    several photos in any order (the number on each is its place), and a
    stray tap does not attach a photo.
  - **The camera tile** is a live `AVCaptureVideoPreviewLayer` of the back
    camera, which fades in over a dark tile at its first frame
    (`isPreviewing`). The panel asks for camera access when it opens: at
    first the tile asked only on a tap, and then opened the full camera,
    so on a first open you never saw the live view. All tiles share one
    session (`CameraSession.shared`) on its own queue; it runs while a
    tile is in a window and stops a second after the last one leaves, so
    a tile built again does not stop it or take the camera from another
    session. Without a camera (the simulator) the tile says "No camera";
    without access, "Allow in Settings".
  - **Photos access:** PhotoKit has no read-only level for listing photos,
    so the panel asks for `.readWrite`. `.limited` shows the allowed
    photos and a Manage tile (`presentLimitedLibraryPicker`); the strip
    follows library changes.
  - **Not rebuilt while streaming:** the "+" button and the panel are
    `.equatable()` views (as the menu was: an open menu was built again 8
    to 9 times a second); the panel keeps its photos and selection in its
    own state. Camera, All Photos, Files, and Paste run when the panel
    has closed (`onDismiss`).

- **A conversation's stream follows its place in a window**
  (`WindowProbe`, UIKit's `didMoveToWindow`), not `onAppear` and
  `onDisappear`. SwiftUI sent `onDisappear` to a conversation it had just
  opened, with no `onAppear` after it, when the list row of a streaming
  agent changed (the detail column was built again). The stop there
  cancelled the stream before its first `state_sync`, so a streaming agent
  showed "Loading agent…" for ever (log: `connect …agent=smith:s13`, then
  `error /events: cancelled` 0.3 ms later). Out of the window counts after
  1 s; the store's `deinit` also ends its stream. A conversation left with
  the keyboard up got no `onDisappear` at all; the probe stops it too.
  `-openCycle` with the `stream` log category (`log stream --level debug`)
  shows each `connect`, `state_sync`, `stop`, and `store gone`.

- **The notification sound is the device's, on the hub**
  (`Smith/Resources/Sounds/smile.caf`, 16-bit PCM, 2 s). The app sends
  `sound` (`smile.caf`, `default`, or `none`) with its registration and
  registers again when you change it; the hub puts it in `aps.sound`.
  Local notifications and the foreground banner use the same choice. The
  preview is a system sound (`AudioServicesPlaySystemSound`), so the
  silent switch mutes it as it mutes a notification. The source `.m4r`
  stays out of git.

- **Push over APNs from the hub** (`services/apns.ts`, `push.ts`).
  - **Registered on the hub's plain path** (`/api/push/` is in
    `hubPaths`), at each launch, when the token or the server changes;
    unregistered when you turn it off or forget the server (also an
    earlier hub, at the next launch).
  - **The environment comes from the profile, not from DEBUG:** a direct
    install (also Release) has `embedded.mobileprovision` with
    `aps-environment` development; TestFlight and the App Store have none
    (production). The entitlement says development; an App Store export
    switches it.
  - **No `remote-notification` background mode:** alerts do not need it.
  - **A push opens its agent** by `machineId` and `agentId` (`smith:<id>`),
    else by the query of `url`; a tap before the list shows waits for it.
  - **The delegate uses the completion-handler forms on the main actor:**
    the async `didReceive` ended off the main thread, and UIKit stopped
    the app at a tap.
  - **"Notify When" are the hub's settings** (`/api/settings/agent`,
    `notifyTurnDone`, `notifyNeedsInput`), as on the web: they apply to
    every device and browser.

- **Agent tab sections fold as on the web** (`agent-panel.tsx`,
  `useOpenSections`): one open state for each section key (`children`,
  `todo`, `jobs`, `timers`), for all agents, kept in UserDefaults
  (`smith.agentSectionsOpen`, as the web's `smith-agent-sections-open`).
  These sections start open, as on the web; the web's Scratchpad and
  Instructions (closed at first) are not on iOS. Our own header button,
  not `Section(isExpanded:)`, whose chevron shows only in a sidebar list.
  `revealJob` now opens Terminal, not a second job viewer in this list.

- **Terminal calls as on the web** (`terminal-call.ts`, in
  `TerminalCall`). The job's name comes from the call's details, then the
  agent's jobs (`/api/agent/extensions`), then the machine's running jobs
  (`/api/resources`, loaded at most once a minute and only for a call
  without a name), then the ID. The running waits are the running
  `terminal` wait calls of the newest turn, read from the conversation,
  so the Agent tab marks the job without a request.
  - **The name is a link in the text** (`smith-job:<id>`, caught by
    `openURL`), not a button: the line is already a button that opens it.
    VoiceOver gets a "Show … in the Agent Panel" action.
  - **The time left and the outcome do not truncate;** the name and the
    pattern do. A running wait shows the time left in place of the
    elapsed time. VoiceOver reads the end as a clock time ("at most until
    11:18 AM"), because a label does not count down.

- **Tailscale SSH checks as on the web** (`tailscaleApproval`,
  `machineNeedsApproval`, and `problemText` of `machine-setup.ts`, in
  `TailscaleCheck`). A problem, a setup failure, or a failed update with
  `reason: "tailscale-check"` (other reasons are ignored), or with the raw
  `# To authenticate, visit: https://login.tailscale.com/…` lines of an
  older hub, needs approval. The URL comes from `url`, else from those
  lines.
  - **Approve in Tailscale is a `MachineCommand`,** so the heading menu,
    the rows, and the page get it from `MachineActions`; Reconnect is
    called Try Again then (`POST …/retry` starts a new attempt at once).
  - **No Repair while an approval URL is open,** as the web: a repair
    starts another SSH connection that needs another approval.
  - **Nothing special when the app comes back from Safari:** the hub keeps
    the SSH connection waiting up to 10 minutes, and the machine events
    bring the machine online.

- **One source for machine actions (`MachineActions`).** The heading's
  menu, the rows of Settings, Machines (context menu, swipe actions,
  VoiceOver actions), and the machine's page get their items, titles,
  and enabled rules from one place, and run them through one
  `MachineActionHost` (the rename alert, the remove confirmation, the
  setup sheet, and the error alert). So they cannot drift apart.
  - **Machines is its own page in Settings,** as Wi-Fi is, so it can have
    a toolbar (Add Machine, Update All) and swipe actions.
  - **The Remove swipe action is red but not `.destructive`:** that role
    made the List take a row away at once, and a canceled Remove then lost
    a row of the list.
  - **New Agent from Settings** closes Settings, then opens New Agent with
    that machine.
  - **Settings opens at a page through a sheet item** that carries the
    path: with a Boolean sheet, its content read a stale path and opened
    at the root.
  - **A machine's notice (an update that ended) shows in Settings** while
    Settings is open; an alert of the view under the sheet does not show.

- **Add Machine and Repair as a native sheet, with the web's calls.**
  `POST /api/machines/setup {target, label?, dataDir?}` or `POST
  /api/machines/<id>/repair` start a job; `/api/machines/setup/<job>/events`
  sends the whole job at each change (and first after a reconnect).
  - **Steps and wording are the web's** (`machine-setup.ts`: the step
    labels, the install step only when it runs, `promptTitle`, the host
    key text, `targetProblem`, `labelFromTarget`, `tailnetTarget`, and
    `tailnetCandidates` for the tailnet list).
  - **Questions are a section of the sheet,** not an alert, so the host
    key's fingerprint is readable and selectable. The hub asks only yes or
    no questions (`host-key`, `install`, `update`), so there is no text or
    secret field: SSH passwords are not typed in Smith.
  - **Cancel asks first** while a step runs or a question waits, then
    `POST …/cancel`. The sheet cannot be swiped away then.
  - **A step that needs a terminal is not done here.** The web opens a
    terminal on the hub (`…/terminal`); the app shows "This step needs a
    terminal. Finish it in Smith on the web." with a button that opens
    the hub's address in Safari, and keeps the job.
  - **Success** shows "Added workbox" (or "server is connected") and
    closes after 1.5 seconds, as the web's toast and close.

- **Machine actions as on the web, on the hub.** The calls are the web's
  (`POST /api/machines/<id>/retry|rename|enable|disable|remove`, `POST
  /api/machines/update {ids}`); each answer has the new list, so the app
  shows it at once, and the machine events bring the rest.
  - **The rules are the web's:** `canUpdateMachine` (remote, enabled,
    older than the hub, or a problem of kind `update`), Update All for the
    machines behind and not updating, Reconnect off while disabled or
    connecting, Try Now only when not online and enabled, the state names
    of `machineStateLabel`, the update steps of `UPDATE_STEPS`, and the
    problem text without its "Run: smith machine …" command.
  - **The web's toasts are alerts here:** an update that this app started
    ends with "server runs Smith 3.2.4", or "Could not update …"; skipped
    machines are listed. A failed action shows the hub's error text.
  - **The heading's menu is a `Menu` with a primary action** (the fold),
    as the project headers, because a context menu did not open on a
    List header.
  - **Rename** is an alert with a text field from the menu, and the Name
    field on the machine's page (it saves when you leave the field, as
    the web's field on blur).

- **SVG favicons: a canvas, not a web view snapshot.** With the iOS 27
  SDK, `WKWebView.takeSnapshot` gave an opaque black picture for any
  SVG (even a plain circle: 97% opaque). The Smith logo
  (`apps/smith/public/favicon.svg`) showed as a black square in light
  mode and a white blob in dark mode.
  - **The fix:** the page draws the SVG into a `<canvas>` and returns
    `toDataURL("image/png")`, which keeps the transparency. The result is
    192 px for 64 pt at 3x, crisp at the 17 pt header size and the 28 pt
    project title.
  - **Dark mode:** a favicon's own `@media (prefers-color-scheme: dark)`
    style (the Smith logo turns white) did not follow the web view's
    appearance in the canvas. So the app decides each such query itself
    before it draws: the matching one becomes `(min-width: 0px)`, the
    other `(max-width: 0px)`. Images are cached per appearance and draw
    again when it changes.
  - **Checked** on the iOS 27.2 simulator at 3x with the real
    `favicon.svg` of Smith and its website, in light mode, dark mode, and
    a change from light to dark while the app runs.

- **Text selection with the iOS 27 SDK.** `.textSelection(.enabled)` on
  `Text` now gives real selection on iOS 27: handles, a part of the text,
  and the edit menu (Copy, Look Up, Translate). Before, it only offered
  Copy for the whole text. The assistant's text had it already; the user
  bubble gets it too.
  - **Assistant text:** a long press selects a word, with handles.
  - **User bubble:** a long press still opens its menu (Copy, Edit); a
    double tap selects a word, with handles. Both work, as checked on the
    iOS 27.2 simulator.
  - **Scrolling** that starts on the text still scrolls and selects
    nothing. Tap-to-expand rows (the work summary, tools) are their own
    buttons, outside the selectable text.

- **Machines: one live list per machine, not hub summaries.** The web
  draws the machines it does not show from the hub's summaries
  (`/api/machines/events`), because it shows one machine at a time. This
  app shows all machines at once, so `MachinesStore` keeps an
  `AgentsStore` for each enabled machine, with its own list stream
  (`/m/<id>/events`) and its own sidebar state
  (`/m/<id>/api/sidebar-state`). Each machine then has the same rows,
  pins, favicons, Show All, and synced Remove from List as the local one.
  For 2 to 5 machines this is one more stream each. The stream of a
  machine that is not online is closed until the hub says it is back.
  - **The selection is an `AgentRef` (machine and path),** because the
    same path (`smith:s2`) exists on each machine. The conversation and
    its sheets get the list of the agent's machine from the environment,
    and its client from that list. A remote agent that opens before the
    machines load (a notification) waits for its machine; it does not open
    the local agent with the same path.
  - **Per-device state per machine:** the folds, the expanded subagents,
    and the old local removed-projects list have a key for each machine.
    The local machine keeps its keys from before machines. Machine folds
    are on this device too.
  - **Local notifications for every machine,** with the machine in the
    subtitle; a tap opens the agent on its machine.
  - **An older hub** (no `/api/machines`, 404) has only the local machine,
    without a heading, as before. One machine shows no heading either.

- **An agent opens at the end of its rows, not at the end of the content
  size.** The bug: sometimes the view opened in empty room below the
  rows.
  - **Reproduced** with `-openCycle` and `-logPlacement`, on every open
    of a 320-item history of short turns. Evidence line:
    `placed offset=5507 content=6046 endTop=5097 lastRow inStack=no
    overshoot=905`.
  - **Cause:** placed at once at its end, the lazy stack reported a
    content size about 900 pt taller than its rows (about 5000 pt with
    code blocks). `scrollTo(endID)` goes to the end of the content size,
    so all 15 retries landed in the same empty room. Then the view showed
    anyway.
  - **Not the cause:** the pager, because a build before the tabs
    (418b9db) shows the same; `reserve` (0 at each open); and the history
    gap (none).
  - **Fix:** `settleAtEnd` decides from the end marker's frame, and only
    while the marker is in the lazy stack (its `endTop` is current).
    - A UIKit jump puts the marker's bottom at the bottom of the view;
      after it, the content size is right again.
    - Without the marker, the rows on screen decide: with none (empty
      room) it goes up a screen; with rows it goes down half a screen.
    - A stale or unknown `endTop` sent the view to the top in one test,
      so it is not used.
    - The same step runs at open, in the watch after open (while the view
      keeps to the end), after Jump to Latest, and when the content gets
      shorter.
  - **Safety net:** after the watch, if the marker shows and the view
    is more than 1 pt below it, it jumps to the end. It never fired in the
    checks.
  - **Checked:** 35 opens of 7 agents (long, short, thinking, the
    history, code samples, the panel agent, a parent), with the Agent
    tab, the keyboard, a send, and a scroll up between them. All ended
    within 2 pt of the end (before: the history every time, and code
    samples now and then).

- **Project header menu.** A long press on a project header shows New
  Agent, Move to Top (not on the first project), Reorder Projects…, and
  Remove from List. VoiceOver gets the same as actions.
  - **Why our own header:** `Section(isExpanded:)`'s system header took
    a long press as a tap, and a `.contextMenu` on a List section header
    did not open. So the header is our own, with the system's chevron, in
    a `Menu` with a primary action. In a List header that primary action
    did not run on a tap, so a tap gesture folds; when both run, the
    second within 0.4 s is dropped.
  - **Remove from List** asks first, then takes the project out of the
    shared project list. That is the server's sidebar state
    (`~/.smith/sidebar.json`), the same list the web sidebar uses.
    - **Sync:** it uses the web's call. `POST /api/sidebar-state` sends
      the whole `projects` list with this client's ID, last writer wins,
      as in the web's `sidebar-sync.ts`.
    - **Live updates:** the web and other devices drop the project live
      (`sidebar_state`), and a removal there reaches the iPhone the same
      way. An older answer (a lower `revision`, or a read while our send
      is in flight) does not put back the old list.
    - **The list shows what the web shows:** only listed projects, once
      the server has a list. It also clears the project's fold (folds stay
      local). Nothing is deleted. The agents still show in search (the
      app's choice), Pinned, and Archived.
  - **As on the web** (`removeProject`, and where it adds projects back),
    the project comes back to the shared list when you open one of its
    agents, start a new agent in it, or restore one of its agents
    (`ensureProject`). It does not come back when an agent there only
    starts to work.
  - **An older build's local list** (`smith.hiddenProjects.<server>`) goes
    to the server one time, then is deleted. A server without
    `/api/sidebar-state` (404) still gets the local list.
  - **Checked the sync** with a temporary XCUITest that talks to the fake
    Smith as the web: a removal in the app reaches the server; an add and
    a removal "on the web" show on the iPhone live; search finds the
    removed project's agent, and opening it puts the project back; and
    the local list migrates once.
  - **Checked** with a temporary XCUITest: tap to fold and unfold, the
    pen, the long press menu (it does not fold), the confirmation, the
    removal and a relaunch, search, and the return after opening its
    agent.

- **New Agent per project.** Each project header has a gray circled plus
  (`plus.circle`, regular weight, in the header's font, so it grows with
  the text), about 16 pt before the folding chevron (the gap scales too;
  `@ScaledMetric`), as in other apps' section headers. It has a 44 pt
  target with negative padding, so the header does not grow, and
  VoiceOver reads "New agent in <project>". The title leaves room for
  both, so a long name ends before them. The
  project page's toolbar button uses its project. Both open the New Agent
  sheet with that project chosen and the prompt focused; Start opens the
  conversation. The web opens an empty draft conversation instead, but a
  conversation here needs an agent path, which the server gives only
  after the first prompt. The sheet is a `.sheet(item:)` that carries the
  project: with `isPresented`, it opened with the first project.
  Not on Pinned.

- **No status line under the agents list.** The server address, version,
  and connection state are in Settings (Server: Address, Version,
  Status); the list ends with its last project.

- **Project icons and folding.**
  - **Icons:** as the web's `ProjectIcon`, `GET /api/files/favicon`
    (with the list's viewer context, kept 5 minutes), then the bytes from
    `/api/files/raw` (`cwd`, `path`, `v`) through `ImageCache`.
  - **SVG:** the server looks for `favicon.svg` first, and `UIImage`
    cannot draw SVG. So an offscreen `WKWebView` draws the SVG into a
    `<canvas>` at the pixel size (64 pt at the screen's scale, fitted and
    centered), and `toDataURL` gives a PNG with its transparency. It is
    drawn one time for each appearance and cached; the other appearance
    draws from the kept SVG without a new fetch, at once when the
    appearance changes.
  - **Fallback:** on any error the icon is the Lucide `folder` symbol.
  - **Folding:** a header of our own with the system's chevron (first
    `Section(isExpanded:)`, see "Project header menu"). The folded sections are kept per server in UserDefaults
    (`smith.collapsedSections.<server>`), not in the server's
    `collapsedProjects` that the web syncs.
  - **Search** shows all matches unfolded and does not change what is
    folded.
  - **VoiceOver:** the header reads the name, "collapsed" or "expanded",
    the count of agents, and what works or waits.
  - **Project page:** the icon goes in the large title
    (`ToolbarItem(placement: .largeTitle)`), not in its folder header.
  - **Checked** with a temporary XCUITest: fold, a relaunch, search,
    unfold, and the header's accessibility value. Screenshots in light and
    dark mode with a PNG and an SVG favicon.

- **Smith on your tailnet.** Settings → Change Server asks the hub for
  `GET /api/tailscale/devices` and shows the devices that run Smith over
  Tailscale Serve (not the current server): the name, the `dnsName`, the
  version. Tap one to switch (it is then a recent server). The online
  devices without Smith are in a folded "Other Devices" row, not tappable.
  The hub's own device (`self`) counts too, when its Smith is not the
  current server ("current" compares the host, so a slash or a port does
  not matter). With none, the footer says that machines added over SSH
  show in the agents list. The section is hidden when the manifest lacks
  the `tailscale-devices` feature, the route is missing (404, an older
  server) or fails, or it answers `available: false`. Every field is optional, and a
  device that does not decode is skipped, not the list.
- **Recent servers.** The app keeps up to 8 servers it connected to (the
  full URL and the time, in UserDefaults), with the current one. The
  Connect screen and Settings → Change Server (a pushed page, with
  Disconnect in its bottom bar) show them in a "Recent" section: the name
  (the host's first label; an IP or localhost with its port), the URL, a
  dot (green when its health check answers within 3 s, gray when not; all
  checked at once when the page opens, and on pull to refresh), and a
  checkmark on the current one. Tap to connect (with the same probe as the
  field), swipe to remove.
- **Connect takes a Tailscale machine name.** Tailscale Serve's
  certificate names the full MagicDNS name, so `https://macbook-pro` fails
  TLS, and the Smith itself listens only on 127.0.0.1. A short name (no
  dot) is looked up on the device with `getaddrinfo` and `AI_CANONNAME`
  (MagicDNS's search domain gives `macbook-pro.tail9da215.ts.net`), a
  Tailscale IP (100.64.0.0/10) with a reverse lookup (`getnameinfo`), off
  the main thread. Then `https://<name>.ts.net`, the input as typed, and
  `http://<input>` are checked in order with the health call; the first
  that answers is saved as a full URL, so the next launch needs no lookup.
  Connect shows "Trying …", then "Connected to …"; on failure it says to
  use the full `.ts.net` name and Tailscale Serve. `ServerAddress` holds
  the pure candidate order (checked with a Swift script: 11 inputs) and the
  lookup (on this Mac, `macbook-pro` gave `macbook-pro.tail9da215.ts.net`).
- **A finished turn's footer says when the agent stopped**, as on the web
  (`formatTurnEnd`): the copy button, the model (its name, or its ID with
  "GPT"), and the latest `endedAt` of the turn ("fake · 11:33 AM"; "Sat
  11:34 AM" within 6 days; "Nov 20, 11:34 AM", with the year when it is
  another year). Hidden while the turn works. VoiceOver reads "Finished at
  11:33 AM"; a long press (and `.help`) shows the full date.
- **Each part shows its time** (the web's `Elapsed`, from the server's
  part times): a tool line counts from `callStartedAt` (when the model
  started to write the call), else `startedAt`, so a long Write counts
  while its arguments stream; its long press and `.help` give "Writing 34s
  · Ran 0.1s · Started 10:42:03 · Ended 10:43:07" without the unknown
  parts. The thinking line and the compaction card show their time, and
  "Compacting…" counts up from `compactionStartedAt`. All running times
  use the one `SecondClock`. A streamed text or thinking block keeps its
  other fields (times, label) when text is added, as the server's copy of
  the client's items now does, so the patches still fit.
- **Tool lines show how long the call took**, as on the web (`ToolHeader`,
  `formatDuration`): "0.4s", "12s", "1m 4s", "1h 2m", from the tool
  block's `startedAt` and `endedAt` (epoch ms), at the end of the line
  before the chevron, muted, in monospaced digits, never compressed (the
  summary truncates first). A running call counts up from one shared
  `SecondClock` that ticks once a second while a running line shows; a
  call without `startedAt`, or one that ended without a result, shows
  nothing. VoiceOver adds ", took 1 minute, 4 seconds" or ", running for
  12 seconds".
- **Previous and Next stop once per message.** The stops are your
  prompts and the notices of other agents (user items), as on the web;
  replies, tools, and "Worked for" are not. After a jump, a settle loop
  puts the row on the anchor line within 1 pt while the lazy stack
  measures rows (it ends when you scroll): before, a row reached by its ID
  stayed 38 pt off, so the next tap stopped at the same prompt again. A row
  within 6 pt of the line is the current stop, not a target, and targets
  within 1 pt of each other are one. A row never measured is reached by
  its ID at once (an animated ID scroll through unmeasured rows landed far
  off). Checked with `-autoJump` on prompts, notices, and long replies: 8
  Previous and 8 Next taps, each to a new stop.
- **Usage bars sit on the middle of the capitals.** A custom
  `VerticalAlignment.capCenter` puts each text at its first baseline minus
  half the cap height of `.footnote` at the current text size, and each
  bar at its center. The real offset came from `UsageBar`: its marks made
  the stack 8 pt tall, the GeometryReader put the stack at its top, and the
  capsules took the stack's height, so the bar was 8 pt thick and 2 pt low.
  Measured in screenshots (3 px per pt): bar and glyph centers within
  0.5 px in light and dark, at the default size and XXL; the content is
  centered in the capsule within 0.5 px.
- **Images open full screen** (`Lightbox.swift`): a tap on any image (of
  your messages, of tools, and markdown images on their own line) opens a
  black viewer with the zoom transition (`matchedTransitionSource` and
  `.navigationTransition(.zoom)` on a `fullScreenCover`); the system zoom
  also gives the drag down to close, with the fade. A paged `TabView`
  swipes through all images of the conversation; each page is a UIKit
  `UIScrollView` (pinch up to 4×, double tap to the point and back, pan,
  rubber-banding), because SwiftUI gestures gave no smooth pinch with pan.
  One tap hides the bar (Close, "n of m", Share with `ShareLink`, which has
  Save Image and Copy). The status bar is hidden: its style follows the
  conversation. Escape (VoiceOver) closes. With Reduce Motion there is no
  zoom; the cover shows with the system's own transition. Images load
  through one in-memory cache (`RemoteImage`, `ImageCache`), so the viewer
  shows the full image at once; `AsyncImage` did not load the images of
  your messages at all.
- **Jump to First loads the head, as on the web** (`conversation-history-
  window.ts`): one page from item 0 (`/api/agent/history?after=0`, 50
  items), kept as `head` in `ConversationState`, with a gap to the tail
  (`older + items`). The gap is a spinner row: when it comes into view
  from above, a forward page (`after=`) goes in below the rows on screen;
  from below, an older page (`before=`) goes in above them, with the hold
  of the top row. When the gap closes, the head joins `older`; rows keep
  their IDs (item keys, or the item's index in the whole conversation), so
  nothing remounts. Jumps to a loaded place scroll smoothly
  (`setContentOffset(animated:)`, which lays out the lazy rows on the way);
  after a load (the head), and to the latest message across the gap, they
  go at once. Every jump stops a fling and ends the hold of a row. The top
  edge reads the live state: a copy from the render started an older load
  after Jump to First, and its hold pulled the view back.
- **Agent rows align their icons to the title line.** The nesting arrow
  and the status (spinner, dot, clock, "?") sit in fixed columns
  (`@ScaledMetric`), each over a hidden line of the title's font, so they
  are centered on the title's first line in a `.firstTextBaseline` stack.
  A spinner or a dot has no baseline, and it sat off the line before. The
  subagent count with its chevron is in the title line, not an overlay
  with reserved room, so a row without a preview is one line.
- **Messages: Copy and Edit as on the web.** A long press on a message of
  yours opens a context menu with the bubble as the preview: Copy (with a
  light tap) and Edit. Edit does what the web's pencil does: `POST
  /api/agent/tree` with the message's `forkEntryId`. The server forks the
  agent from before the message, returns its text (`editorText`; images
  come once in the next state as `uiState.editorImages`), and the stream
  follows the new agent. The composer takes the text and images and
  focuses. Edit is off while the agent works (the server refuses it). The
  bubble's text is no longer selectable: a long press is the menu. Notices
  (job, subagent, timer) have Copy only. A finished turn ends with a copy
  button, as on the web: it copies every text block of the turn and the
  compaction summaries (no tools), joined by blank lines, and shows a
  checkmark ("Copied") for 1.4 s.
- **Text selection in agent messages** is `.textSelection(.enabled)` on
  the markdown and the code blocks. Each paragraph, list item, and code
  block is its own `Text`, so a selection stays in one of them. The app
  builds with the iOS 26.2 SDK (Xcode 26.2), so on iOS 26 a long press
  copies a whole paragraph; the iOS 27 selection with handles may need the
  iOS 27 SDK.

- **The conversation shows only when its last row is in view.** Opening a
  long, heavy agent (for example from a subagent's parent link) sometimes
  showed a blank view: the scroll to the end landed in space past the real
  end, as the lazy stack's height estimate was about 1,700 pt too big and
  no row was in the stack (the UIKit content size was wrong too, so an
  offset clamp did not see it). `placeAtEnd` now waits for the
  `ScrollViewReader`, scrolls again until the last row is in the lazy
  stack and in the visible area, and watches for 2 s after the reveal.
  Later, when the content gets shorter while you are at the end and the
  last row is not in view, the view goes to the end again.
- **Soft scroll edges everywhere**: every vertical list, form, and scroll
  view (agents, Agent tab, job output, settings, new agent, archived,
  queue and its editor, model and usage sheets) has
  `.scrollEdgeEffectStyle(.soft, for: .all)`, and bars over them are
  `safeAreaBar`s, so content blurs softly under every bar. The
  conversation's `UICollectionView` sets `topEdgeEffect.style` and
  `bottomEdgeEffect.style` to `.soft` itself: the SwiftUI modifier sets
  only SwiftUI's own scroll views. Horizontal
  scrolls (code, tables, attachments, effort capsules) and the small output
  boxes in the conversation have no bar over them and keep the default.
- **The shimmer is the web's** (shadcn `shimmer`): the text keeps its
  muted color, and a band of the text color sweeps across it every 2 s,
  drawn only on the glyphs (an overlay masked by the text itself). An
  earlier version masked the text with a gradient and dimmed parts of it.
  With Reduce Motion it does not move. The "Working…" line has it too.
- **The model button is in the composer, and the usage in the Agent
  tab.** With the tab bar under the composer, a row of capsules under
  the composer made three bars at the bottom. The model button sits
  right of "+" in the face of "+" (a `tertiarySystemFill` capsule of the
  same height, no chevron, as "+" has none), and reads "Model, Opus 5.5,
  effort Medium" to VoiceOver. The usage meters are a row at the top of
  the Agent tab (also above "Nothing Here Yet"), with a chevron, and open
  the same usage sheet. There they have room: one meter under the
  other, with the web's long labels ("Context", "5h", "Week") on the
  left, the percent on the right, and a bar at the full width below. The composer now sits 8 pt above the tab bar.
- **Usage as on the web** (`context-usage.tsx`): the same parsing of the
  context usage (with the web's fallback keys for 5h and weekly quotas),
  `GET /api/provider-usage`, labels, and colors (yellow only when usage is
  ahead of the pace). Before the tab bar (see above), the usage was in a row under the composer, not in
  its toolbar, so the toolbar has room for the Follow-up, Steer, and Stop
  buttons. Two Liquid Glass capsules (`.buttonStyle(.glass)`, about 32
  pt tall, in a `GlassEffectContainer`): "Opus 5.5 · Medium ⌄" opens the
  model sheet, and the gauges ("C ▬ 19%", 36 pt bars with the pace mark,
  centered with their text) open the usage sheet. A `ViewThatFits` drops
  the gauge labels first, then the percents (they stay in the
  accessibility values and the usage sheet), then the effort as a last
  resort; the row never wraps. VoiceOver reads "Context, 19 percent used". "+", Send,
  Follow-up, Steer, and Stop share one face (`RoundFace`): one diameter,
  one hit area, glyphs at 45% of it in bold; "+", Follow-up, and Steer
  also share the gray circle (`tertiarySystemFill`, no outline). Settings has the web's "Compact at" (`compactAtTokens`, `POST
  /api/settings/agent`), with its token format ("200k", "1.5M", empty =
  Auto). The Usage sheet of the Agent tab has the same field below its
  Context rows, for the agent's machine. The field also saves when its
  sheet closes.
- **A message you send stops below the soft edge.** The soft scroll edge
  reaches about 28 pt below the top bar (measured by screenshots with and
  without it, `-noTopEdge`; no API reports it), so the message stops 38 pt
  below the measured top inset. The scroll goes to that offset (the
  scroll position's point): `scrollTo(id, anchor: .top)` stops at the bar,
  and an ID on a marker in a row's background was not found. The debug launch
  arguments in the table above are only in Debug builds.
- **"Show All" instead of "Show N more"**: the project limit counts the
  rows of the tree (an open parent's subagents too), in list order, like
  the web's flat list of agent keys, and a closed parent with a busy
  subagent counts as busy. The hidden agents are on a pushed page (the
  same `AgentListView` with a `project`), not in a growing list, as iOS
  lists do. On that page a tap also sets the selection, because a pushed
  list's selection may not take a tap on iPhone.
- **The text moves with the keyboard through SwiftUI, not by hand**
  (replaces a `keyboardWillChangeFrameNotification` handler in
  `ScrollViewHandle` that animated the UIKit `contentOffset` itself). See
  the decision at the top.
- **Tool rows port the web's trace design** (`ui/trace.tsx`,
  `conversation-view.tsx`): the same names, summaries, diff counts, "Worked
  for" grouping, and 8 pt between lines in a row (16 pt otherwise). The
  open content is built only while a row is open, so the scroll stays
  smooth. The assistant items of one turn are one row of the lazy stack,
  so the "Worked for" line can hold the work of all of them. Open state is
  kept in memory by tool call ID (`OpenRows`), not saved, like the web's
  remembered state for the page. `-openRows` exists only in Debug builds.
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
- **One reducer.** `ConversationState` is a value type with pure `apply`
  functions for the deltas and patches.
- **Loading without a jump.** The conversation renders hidden behind
  "Loading agent…" until the first full `state_sync` is in and the scroll
  view sits at its end (`defaultScrollAnchor(.bottom)` and two
  `scrollTo(edge: .bottom)` passes), then shows. A burst of simulator
  screenshots of a 90-message agent showed no partial frame and no jump.
- **No following the end, as on the web** (the shadcn MessageScroller
  defaults there: no auto-scroll, no peek of the previous item). When a
  new user message comes in soon after a send from this app, the view
  scrolls it to the top in one spring (see "Send shows the message at
  once"), with room below the last row (`reserve`: the visible height
  minus what is below the message), which shrinks as the reply grows. The
  size-change anchor is the top, so new text and tool rows below do not
  move the view. The keyboard goes away on send. Scroll to Bottom removes
  the room and goes to the last row.
- **Follow-up, Steer, and Stop buttons while the agent works**, as on the
  web (`composer-panel.tsx`), instead of a Send with a touch-and-hold menu.
  The list icons are Lucide's `list-end` and `list-start`, as on the web.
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
  drag. VoiceOver has Move Up and Move Down actions. Notices of other
  agents move too, as on the web: they are inbox items as prompts are
  (they were `moveDisabled`, so a queue of notices did not drag at all).
  Edit (handles on each row) is the second way. Checked with a
  temporary XCUITest (not kept): a long press and drag moved a notice in
  its lane and a follow-up into the empty Steer lane.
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
- **Local notifications only without push**: they fire while the app
  runs when an agent becomes unread-done or starts to wait, not for the
  agent on screen, and only when the hub does not push to this iPhone
  (`PushManager.active`), so nothing alerts twice. The app asks for
  permission when the agent list first shows.
- **One model-and-effort button that opens a sheet**: the model name,
  then the effort in muted text. On a narrow screen the model name
  truncates, never the effort. The sheet (medium and large, with a drag
  indicator; the usage sheet has the same style, `composerSheet()`) has
  the effort as a segmented control for up to 4 levels, else a row of
  capsules, and the models by provider. Changes apply at once with a
  selection haptic. Choosing a model keeps the sheet open, so the effort
  can be set after it; Done closes it. The server sends only the ID, name,
  provider, and reasoning flag of a model, so a row shows the ID and a
  Reasoning tag, not a context size. It replaced a menu with Model and
  Effort submenus.
- **Native look.** `NavigationSplitView` (sidebar on iPad, stack on iPhone),
  large titles, inset lists, system colors, Lucide icons as custom symbols, Liquid Glass for the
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
- **`seed-subagents.mjs` makes the tree through the fake model's
  `call spawn_subagent {json}`**. The fake reads trigger words ("slow
  steps", "ask") anywhere in a prompt, so the goals of nested subagents
  hold them as `\u` escapes, and the parent does not act on them itself.
- **No `scrollTargetLayout` on the conversation.** With the rows as scroll
  targets, a slow drag that brought a very tall row into the lazy stack (an
  answer with a code block in each language) hung the app in layout, and
  the content moved 16 pt sideways now and then. A scroll to a row uses
  `ScrollViewReader` instead; edge and pixel scrolls use `ScrollPosition`.
  `CodeBlockTests.testSlowDragsThroughATallAnswer` hangs without the fix.
- **The composer is a `safeAreaBar`**, not a `safeAreaInset`, so the
  scroll view's soft edge goes under it as under the navigation bar. In
  that bar, a `Menu` with a primary action did not take a tap, so the Send
  button while the agent works is a `Button` with a context menu (steer).
- **The jump buttons are a row in the bottom bar**, above the composer
  and the queue (it scrolls by the ID of a
  view at the end (`ScrollViewReader`): `ScrollPosition.scrollTo(edge:)`
  did nothing after the first time. A tap during a fling first stops it
  (`ScrollViewHandle`, the UIKit scroll view: `setContentOffset` to where
  it is), as a scroll while the content still moved was lost).
- **One composer layout**: the full container all the time. A closed,
  one-row capsule (as in the Claude app) was tried and dropped, and so was
  a Hide Keyboard button: a drag down or a tap on the conversation hides
  the keyboard.
- **The normal keyboard**, with QuickType suggestions and autocorrection.
  A keyboard without them was tried and dropped at the user's request.
- **Short model names, as on the web** (`ModelOption.shortLabel`, the
  web's `shortModelLabel`): the family word that all names of a provider
  share ("Claude ") is left out; a provider with one model keeps the full
  name. The Model sheet has a section for each provider.
- **No automated tests.** UI tests were slow (1 to 3 s for each tap) and
  broke on timing, and the unit tests went too. The user tries the app by
  hand on the iPhone, with `scripts/run-iphone.sh` for a build in seconds.

## Not done

- In the Changes tab: staging single lines or hunks.
  A fold of a commit's diff shows its count but does not open
  (the patch has no text for it).
- In Files: create, rename or delete files and folders.
- Move an agent to a different machine. Hide or reorder machines in the sidebar.
- Edit a queued message's images or insert a new message inside the queue.
- On the Agent tab: creating a new timer or watch.
- The device's own name in the hub's list: iOS gives "iPhone" without the
  user-assigned device name entitlement, which Apple must grant.
- Syntax colors for other languages (they show as plain monospaced text).
- Automated tests (by design: the app is tried by hand on the iPhone).
