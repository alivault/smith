# Rebuilding the conversation list

The conversation list of the app is a SwiftUI `LazyVStack` with estimated
heights, steered by timed loops. Four bugs come from that design: the
flying copy, the Send animation, the jumps, and the blank or wrong view at
open. This note compares four replacements, picks one, and records the
migration: its design, the matrix of checks on the simulator and the
iPhone, what it deletes, and the risks. The work is on the branch
`ios-list` (the new list is the default there; the old one stays behind
`-listEngine current` in Debug), and the deletion of the old list is one
commit on `ios-list-delete`.

## Summary

- **Choice: a `UICollectionView` with exact heights** (`ChatList.swift`),
  one row per block of a turn ("segment"). The user chose it after the
  prototype; phase 1 made it pass the open test at the root, and phase 2
  (6 steps) brought it to the old list's features and passed the matrix
  below.
- **Why the old list fails:** a page loads at open with a short first part;
  the long replies go in above with estimated heights, and the timed loops
  place the view on estimates. On a heavy agent (two replies of 35,000
  characters), 12 of 12 opens ended in the middle of a long reply, not at
  the end.
- **Why the first collection prototype failed, and the fix:** when the
  layout set a new content size and the offset was out of its range,
  `UIScrollView setContentSize:` called `_adjustContentOffsetIfNecessary`.
  Our layout pass ran inside SwiftUI's animated transaction, so UIKit made
  that adjustment an animated scroll
  (`performWhileAnimatingAutomaticContentOffsetAdjustments` →
  `_applyAutomaticAdjustedContentOffset:` → `setContentOffset:animated:`).
  Its `UIScrollViewScrollAnimation` then moved the offset for 0.3 s toward
  an old place, over ours (the device log: estimate 47,189 pt, real
  17,748 pt, offset left at 9,271). Fix: no estimates (a segment is in the
  layout only when it is measured), every layout change in
  `UIView.performWithoutAnimation`, and offsets set with
  `setContentOffset(_:animated: false)`, which also stops a scroll
  animation of UIKit's.

## The design (`Smith/Views/ChatList.swift`)

- **Segments.** A turn is several rows: your message; the one line of the
  steps (live, or of a finished turn) and, when it is open, each step;
  each thinking block, card, or question;
  each part of an answer's Markdown (blocks of up to 600 characters); the
  footer; "Working…" at the end while the agent works. A code block of
  more than 3,000 characters goes in parts of 40 lines (the header and
  Copy of the whole code on the first, every part as wide as the longest
  line), and a table of more than 30 rows in parts of 25 rows (the
  header on the first, the whole table's column widths on every part).
  The top's marker ("Start of conversation", or the spinner of older
  pages) and the gap after the first page are segments too.
- **Exact heights only.** `SegmentHeights` keeps each segment's height by
  ID, content version, width, and text size, for all lists of the app (an
  agent opened again measures nothing). The sizer is a
  `UIHostingController` with the same view as the cell, with the view's
  text size as SwiftUI's `dynamicTypeSize`; both round to the pixel grid.
  Rows of one line share one height (`heightClass`), so a new step
  measures nothing. A cell reports its own height when it changes (an image that loads, a
  group that opens), for the content version it drew.
- **Open.** The segments of the last 2.5 screens are measured before the
  first layout; the view is at the end in the first frame. The older
  segments are measured from the end up, about 6 ms in each frame, and go
  in above with their exact height, as an older page does. A new width or
  text size lays again from the first visible segment (at least 2.5
  screens), and the rest by the same fill.
- **One rule, in one place** (`ChatController.ruleTarget`). Every change
  (an update, the fill, a cell's height, the insets, the frame, a resize)
  computes the frames, then the offset: at the end, keep the end; a sent
  message under the bar, keep it there (with Auto-Scroll, the end holds
  once the reply fills the room); else keep the first visible segment
  where it is (its row's first segment when it went away, as when a
  finished turn folds its tool lines). A segment's ID comes from its own
  entry, never from the turn's first loaded item, which changes with each
  older page. A tap on the steps keeps that line in place, with room at
  the end when the content gets too short. A fold that would take away the
  text being read waits until it is out of view. The layout's
  `targetContentOffset(forProposedContentOffset:)` gives UIKit the same
  target. UIKit never animates the offset (`ChatCollectionView` turns an
  animated `setContentOffset` into a direct one).
- **Motion.** A jump, Latest, First, the status-bar tap, and Send are one
  glide: a display link steps a critically damped spring (0.38 s) to a
  target that it reads on each frame, so it ends on it. A jump of more
  than 3 screens first goes at once to 2 screens before its target, then
  glides those 2 screens. Reduce Motion sets the offset at once.
- **Streaming.** While a reply streams, the list updates at most every
  100 ms; a row's segments come from a cache when the row did not change;
  new segments go in as inserts (no `reloadData`), so the cells on screen
  stay.
- **The conversation keeps its list.** A page pushed over the tabs ends
  the tab's content, and SwiftUI builds it again on Back. The controller
  belongs to `ConversationView`, and the same collection view comes back
  with its offset; the store stays too (before, Back made a new store and
  loaded the whole conversation again).
- **Log** (`-logEngine YES`, `Documents/engine.log`). `ChatCollectionView`
  logs every offset change with its cause. A change that is not ours is
  "UNOWNED", with UIKit's stack. UIKit's own adjustment inside our pass
  is "uikit-clamp in <cause>", or "<cause> via layout" when it lands on
  our target. `StreamProbe` logs a stream's main-thread CPU (from
  `thread_info`), dropped frames, and update times; `MotionProbe` the
  frames of each glide.

## Results

### Simulator, the four prototypes (before phase 1)

Agents of the fake hub: s2 (short turns, about 5,400 pt), s1808 ("heavy":
21 items with two replies of 35,000 characters, about 87,000 pt).

| Scenario                             | Current                | Inverted        | Window                   | Collection (prototype) |
| ------------------------------------ | ---------------------- | --------------- | ------------------------ | ---------------------- |
| Open s2, 8 opens: end at t ≤ 4 s     | 8 of 8                 | 8 of 8          | 8 of 8                   | 8 of 8                 |
| Open heavy, 12 opens: end at t = 4 s | **0 of 12**            | 12 of 12        | 12 of 12                 | 8 of 12 (estimates)    |
| Send: message's error at 1 s         | 0.2 pt (217 pt at tap) | 32 pt, constant | 16 pt, 1 miss at 0.3 s   | 0 pt                   |
| Jump error                           | ≤ 0.2 pt (earlier)     | not logged      | 0–12 pt, once −12,759 pt | 0 pt (once −133 pt)    |
| First / Latest over 40,000+ pt       | some are cuts          | animated        | cuts                     | animated               |
| Dropped frames, a 41,000 pt glide    | 20 of 21               | 9 over 7 frames | —                        | 1 of 29                |
| Tap to first moving frame            | 90–1,785 ms            | 34–947 ms       | 108–847 ms               | 35–268 ms              |

### Device (iPhone, Debug, the long conversation of s313345, read only)

One open of each, then Previous ×3, Next ×2, Latest, First, Latest,
Previous, Latest.

| Scenario                          | Current                               | Inverted              | Window                | Collection (prototype)       |
| --------------------------------- | ------------------------------------- | --------------------- | --------------------- | ---------------------------- |
| Open: end at t ≤ 2 s              | yes                                   | yes                   | yes                   | **no** (the UIKit animation) |
| Tap to first moving frame         | 33–65 ms, First 586 ms                | 28–58 ms              | 43–58 ms              | 18–65 ms                     |
| Previous / Next                   | cuts (2 frames) or no motion (2 of 3) | 440–620 ms glides     | about 600 ms          | 550 ms glides, 0–3 dropped   |
| First / Latest (10,000–29,000 pt) | Latest: a cut of 26,141 pt in 95 ms   | animated, 0–5 dropped | animated, 0–2 dropped | animated, 1–8 dropped        |
| Jump error at the end             | not logged                            | not logged            | 4–12 pt               | 0 pt                         |

What the user felt as "the jump back button is worse" is in the first
column: on the device, Previous was a cut of two frames, or did nothing;
Latest was a cut.

### Device, the four prototypes (iPhone, Debug, s313345, read only)

One open of each, then Previous ×3, Next ×2, Latest, First, Latest,
Previous, Latest.

| Scenario                          | Current                               | Inverted              | Window                | Collection (prototype)       |
| --------------------------------- | ------------------------------------- | --------------------- | --------------------- | ---------------------------- |
| Open: end at t ≤ 2 s              | yes                                   | yes                   | yes                   | **no** (the UIKit animation) |
| Tap to first moving frame         | 33–65 ms, First 586 ms                | 28–58 ms              | 43–58 ms              | 18–65 ms                     |
| Previous / Next                   | cuts (2 frames) or no motion (2 of 3) | 440–620 ms glides     | about 600 ms          | 550 ms glides, 0–3 dropped   |
| First / Latest (10,000–29,000 pt) | Latest: a cut of 26,141 pt in 95 ms   | animated, 0–5 dropped | animated, 0–2 dropped | animated, 1–8 dropped        |
| Jump error at the end             | not logged                            | not logged            | 4–12 pt               | 0 pt                         |

What the user felt as "the jump back button is worse" is in the first
column: on the device, Previous was a cut of two frames, or did nothing;
Latest was a cut.

### The matrix: simulator (iPhone 18 Pro and iPad, Debug, fake hub)

Fake agents: s1808 ("heavy": two replies of 35,000 characters), s389
(short), s2 (many 2,000-line replies, 390,000 pt), s1905 (213 items, 5
pages), s3154 ("giant": a code block of 1,500 lines and a table of 400
rows), s3203 (783 items).

| Case                                         | Result                                                                                                               |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Open heavy, cold                             | end in the first frame in 35 of 35 opens; last segment visible at every check to 4 s; 0 blank; 0 UNOWNED             |
| Open short, cold; warm opens                 | 20 of 20 and 20 of 20; warm opens measure 0 ms (the cache)                                                           |
| Open during a stream, Auto-Scroll on and off | 6 of 6 at the end; last segment visible at every check                                                               |
| Measuring before the first frame (Debug)     | 69–190 ms; the slowest segment 62 ms (the first part of the giant table)                                             |
| Send                                         | bubble at once; under the bar by 1 s (0.0 pt); one glide                                                             |
| Send held back 6 s; a failed Send            | stays under the bar, the late reply moves nothing; after a failure the end again, the text back in the composer      |
| Auto-Scroll on / off                         | on: the message stays until the reply fills the room, then the end follows; off: the message stays (0.0 pt at 1–4 s) |
| Your scroll during a stream                  | after the drag, only your offset changes; the rule never moves the view                                              |
| Stop while reading in the reply              | the turn folds (586 → 588 segments), 0 offset change                                                                 |
| Keyboard                                     | the end stays (`insets rule:end`); no flying copy in the screenshots                                                 |
| Previous / Next / Latest / First             | every jump ends at 0.0 pt; far jumps skip to 2 screens before, then glide: 1–4 dropped frames over 42,000–86,000 pt  |
| History: older pages, the gap, First         | 4 pages and 2 gap pages go in by the fill or below the screen: no visible move; First loads the head, then one glide |
| Row height changes                           | "Worked for" opens (18 → 58 pt): the rule keeps the end; a stale report of an older version is ignored               |
| Back from a pushed file                      | the same place (screenshots equal), no reload                                                                        |
| Rotation (iPhone, iPad), Dynamic Type L→XXL  | the place is kept; 6–15 segments measured at once (11–40 ms); 0 cell corrections                                     |
| Text selection, menus, status bar, VoiceOver | Copy/Look Up/Translate; Copy/Edit; the status bar glides to the start; the accessibility tree is in list order       |
| 783 items (1,045 segments)                   | all pages by the fill; First/Latest drop 1 frame; memory 56 → 61 MB                                                  |
| Giant blocks                                 | longest frame 873 → 117 ms (parts), 33 ms with the far-jump skip; 0 seams in the screenshots                         |
| Stream "long" (2,000 lines in 10 s)          | main-thread CPU 71% at first → 45–46% (also at the end of the 783-item conversation); 195 dropped frames in 10 s     |
| Stream "endless" (a word every 120 ms)       | 22–24% main-thread CPU; 3.9–5.6% dropped frames with drags up and down (Debug)                                       |

### The matrix: device (iPhone, Release with the debug checks, read only)

The conversation of s313345 (104 segments, about 20,000 pt).

| Case                                          | Result                                                                                        |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Opens: 5 first in a process, 2 warm           | end in the first frame 7 of 7; 0 UNOWNED                                                      |
| Measuring before the first frame              | cold 14–21 ms (16–24 segments; slowest 4.4 ms); warm 0 ms; fill done 71–525 ms after the open |
| Previous ×2, Next                             | 0.0 pt; 18–33 ms to the first moving frame; 550 ms glides, 1–2 dropped frames                 |
| Latest, First (15,934 pt), Latest (20,258 pt) | 31–141 ms to the first moving frame (First: the skip); 0 dropped frames                       |
| A working agent, 30 s, with drags             | 0.4–0.8% dropped frames (5–9 of 1,800), 4–5% main-thread CPU                                  |

The working agent of the device run was this conversation's builder (a
turn of shell commands, 14 list updates in 30 s), not a fast text stream:
the 1% target is met for it, but a reply that streams text fast is not
measured on the device yet.

## The blank view

- **Earlier, 9 of 12** opens of s2 logged `BLANK` at "placed": s2's loaded
  page then held its 2,000-line "long" reply, with estimated heights of
  25,000 to 113,000 pt. Later sends pushed that reply out of the first
  page, and s2 had only short turns: 0 of 48. On the device, the
  conversation of s313345 has no giant reply: the open was right.
- **The test that fails on the old list:** the heavy agent s1808
  (`TEST_RUNNER_AGENT=smith:s1808`, 12 opens): the view ends in the middle
  of a long reply in 12 of 12 opens (3 of 12 already at 2 s). The blank
  counter does not see it: the giant row's frame covers the screen, so
  "a row is in view" is true, though the screen shows the wrong place (or
  nothing, while that row draws). The new list passes it 35 of 35.

## What the migration deletes (commit on `ios-list-delete`)

`git diff --stat`: 7 files, 406 insertions, 2,431 deletions.

- In `ConversationView.swift` (−1,435 lines): `placeAtEnd`,
  `settleAtEnd`, `scrollToBottom`, `jumpToRealEnd`, `lastRowInView`, the
  `positioned` gate; `offTheRows`, `guardTheRows`, `covered` and
  `coveredOffset`; `anchor(_:retry:)`, `updateReserve` and `reserve`,
  `keepsEndAsKeyboardMoves`, `follow`; `jump(to:)`, `land`, `endJump`,
  `nextStop`, `place`, `glide`, `scrollToEnd` with its cover,
  `jumpToFirst`, `glideToTop`, the jump buttons; `loadOlder` and
  `loadGap`; the lazy stack (`messages`, `rowView`); `ScrollTracker`,
  `JumpState`, `SpinnerRing`; `logPlacement`, `logJump`, `startJumpLog`,
  `debugChecks`, and `-logPlacement`, `-logJumps`, `-debugShrink`,
  `-debugBarGrow`, `-debugKick`.
- `ScrollViewHandle.swift` (all).
- `ListEngines.swift` (all): the inverted and window engines, the
  `ListEngine` flag. Its debug tools (`EngineLog`, `StreamProbe`,
  `MotionProbe`, `AutoJumps`) move to `ListDebug.swift`.

## Soft edges, and what a SwiftUI scroll view gave for free

The user's check of the new list on the iPhone found the soft scroll
edges missing (iOS 26 and later). The cause: `scrollEdgeEffectStyle(.soft,
for: .all)` sets only SwiftUI's own scroll views (tried on the
representable: no change). The collection view kept UIKit's `.automatic`
style, which UIKit drew as the hard edge: a cut and a line under the
navigation bar and above the jump buttons. The bars were known already
(the navigation bar, and the `safeAreaBar` with the jump buttons and the
composer), so `topEdgeEffect.style = .soft` and `bottomEdgeEffect.style =
.soft` are the whole fix. Screenshots: `~/.smith/scratch/list/edges/`
(`before-current-*` the old list, `before-collection-*` the new list
before, `after-collection-*` after; light and dark; top and bottom).

The audit, on the simulator (iPhone 18 Pro and iPad Pro, iOS 27.2):

| What                                         | Result                                                                                                                                                         |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Soft edges, top and bottom, light and dark   | **fixed**: as the old list; at "Start of conversation" nothing shows under the bar; during a stream the reply blurs under the jump buttons and the composer    |
| Reduce Transparency, Increase Contrast       | same: the system draws the edges solid in both lists                                                                                                           |
| A sent message under the top bar             | same: 38 pt below the bar's inset, under the soft edge and readable; 0.0 pt at 1 s                                                                             |
| Scroll indicator                             | same: between the bars, visible while scrolling                                                                                                                |
| The bars' look at the scroll edge            | same: in iOS 26 the edge effect is the bars' background                                                                                                        |
| Keyboard: dismiss by drag, composer          | same: interactive dismiss; the composer follows (a `safeAreaBar`); the end stays (`insets rule:end`)                                                           |
| Keyboard: a tap on the conversation          | **fixed**: the old list hid the keyboard on a tap (as Messages); the new one did not. A tap gesture that does not take the tap from the rows                   |
| Bounce at both ends                          | same: UIKit's rubber band (`alwaysBounceVertical`)                                                                                                             |
| Status-bar tap                               | same: one glide to the first message                                                                                                                           |
| iPad width, iPhone landscape                 | **fixed**: the rows went under the iPad's sidebar, and 5 pt into the landscape safe area; the view now ignores the safe area only at the top and bottom        |
| Hardware keyboard (arrows, Page, Space, ⌘↑↓) | same: in the simulator, neither list scrolls by keys (XCUITest `typeKey`); not tried with a real keyboard                                                      |
| Pointer and trackpad on iPad                 | not tried (XCUITest has no trackpad scroll); UIKit's default for a scroll view                                                                                 |
| Context menus, drag previews                 | same: text selection (Copy, Look Up, Translate) and your message's menu (Copy, Edit); no row is draggable in either list                                       |
| VoiceOver three-finger scroll                | not tried (needs VoiceOver on). UIKit scrolls the page; its animated offset is set at once (logged "uikit-animated", not UNOWNED), so the page change is a cut |
| Auto-Scroll, the jump buttons' glass         | same                                                                                                                                                           |

Regression after the change: 3 heavy cold opens at the end in the first
frame, Send 0.0 pt at 1 s, jumps 0.0 pt, the keyboard (`insets rule:end`),
the status bar, 0 UNOWNED.

## The keyboard's motion

The user's second check on the iPhone: at the end of a conversation, the
text snapped up when the keyboard opened, and down when it closed, while
the composer slid with the keyboard. The cause: the keyboard's new insets
come inside UIKit's keyboard animation block (0.383 s), and the list
applied them, and the rule's offset, in `performWithoutAnimation` (the
phase 1 rule against UIKit's own animated adjustment). The probe
(`-logKeyboard YES`) showed the offset at its new value before the first
frame of the keyboard: the gap between the composer's top and the end of
the conversation went from 296 to 70 pt over the motion (a snap).

The fix: the rule still sets the target; when the insets change inside an
animation (the keyboard's block, or an animated SwiftUI transaction through
`context.animate`) and no row changed in the same update, the insets and
the rule's offset are set inside that animation (cause "keyboard"). The
layout then lays the cells for the new offset without animation, with the
rule's target given to UIKit's layout. A content change during the motion
goes through the rule as before, at once. Not animated: a new size in the
same pass (a rotation with the keyboard up).

Per frame (simulator, 60 fps, the gap between the composer's top and the
end of the conversation on screen, from the presentation layers;
`~/.smith/scratch/list/keyboard/gap-table.md`, with the recordings):

| Case                                       | Old list                   | New, before        | New, after                                                                      |
| ------------------------------------------ | -------------------------- | ------------------ | ------------------------------------------------------------------------------- |
| Open at the end (heavy agent)              | gap range 64 pt (18 steps) | 226 pt (a snap)    | **0.0 pt** on all 23 frames                                                     |
| Close at the end                           | 0.0 pt                     | 229 pt (a snap)    | **0.0 pt**                                                                      |
| iPad, docked keyboard, open and close      | —                          | —                  | 0.0 pt                                                                          |
| During a stream, Auto-Scroll on            | —                          | —                  | 0.0–0.1 pt                                                                      |
| Interactive dismiss (a drag on the list)   | steps up to 15 pt          | steps up to 6.3 pt | steps up to 6.3 pt (the finger moves the list)                                  |
| Short conversation (less than a screen)    | nothing moves              | nothing moves      | nothing moves                                                                   |
| Scrolled up                                | the place stays            | the place stays    | the place stays (offset unchanged)                                              |
| Pinned message after Send, keyboard closes | —                          | —                  | the message stays under the bar                                                 |
| Rotation with the keyboard up              | —                          | —                  | **fixed**: before, the end stayed 390 pt above the composer after rotating back |
| Reduce Motion (set in the simulator)       | —                          | —                  | 0.0 pt (the simulator's keyboard still slid)                                    |

Not tried: the hardware keyboard toggle and the dictation bar (the
simulator has neither in a UI test), iPad floating and split keyboards; the
emoji keyboard has the same height here (no motion). Regression after the
fix: 3 heavy cold opens at the end in the first frame, Send 0.0 pt at 1 s,
jumps 0.0 pt, the status bar, 0 UNOWNED in every run.

Other animated system behaviors that the "never animate the offset" rule
could flatten:

| What                                                                    | Result                                                                                                                                                          |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status-bar tap                                                          | animates as before (one glide)                                                                                                                                  |
| VoiceOver, Full Keyboard Access, a focused text field (a Question card) | **fixed**: UIKit's animated scroll outside our passes and outside UIKit's layout now animates (logged "system scroll"); before, a cut. Not tried with VoiceOver |
| Dynamic Type, rotation                                                  | same: both lists lay again at once                                                                                                                              |
| Find or search in the conversation                                      | none in either list                                                                                                                                             |

## Risks

- **Cells are UIKit's.** SwiftUI's environment does not reach them: the
  controller passes the store, the lightbox, `openURL`, and
  `openAgentPath`. A row view that reads another required value would
  crash in a cell (each row kind is checked; `MachinesStore` is read only
  by pushed pages).
- **A fast text stream on the device** is not measured yet (see above).
  On the simulator in Debug, "endless" with drags drops 3.9–5.6% of the
  frames. If the device misses 1%, the next levers, in order: measure and
  redraw only the growing last part; fewer list updates while the finger
  is down; plain paragraphs drawn by TextKit in a UIKit cell.
- **Far jumps** show a cut to 2 screens before the target, then the glide
  (a choice: a glide over 40,000 pt dropped frames).
- **Selection** stops at the end of a segment (a long answer is several
  segments).
- **The sizer and the cell** must stay equal (the same view, the same
  text size, the same pixel rounding); a difference is corrected by the
  cell's report, by the rule.

## Plan

Done: phase 1 and steps 1–5 of phase 2 (history, streaming and
Auto-Scroll, system behavior, giant blocks and long glides, the matrix).
Step 6 is ready: the new list is the default on `ios-list`, and the
deletion is one commit on `ios-list-delete`. The user tries the new list
on the iPhone by hand (opens, Send, jumps, streaming); then
`ios-list-delete` goes into `ios-list`, and `ios-list` into `ios-swift`.
