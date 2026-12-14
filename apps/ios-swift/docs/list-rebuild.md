# Rebuilding the conversation list

The conversation list of the app is a SwiftUI `LazyVStack` with estimated
heights, steered by timed loops. Four bugs come from that design: the
flying copy, the Send animation, the jumps, and the blank or wrong view at
open. This note compares four replacements, picks one, and plans the
migration. The prototypes are on the branch `ios-list` (Debug only:
`-listEngine current|inverted|collection|window`, `-logEngine YES`).

## Summary

- **Choice: a `UICollectionView` with exact heights** (`ChatList.swift`),
  one row per block of a turn ("segment"). The user chose it after the
  prototype; phase 1 below makes it pass the open test at the root.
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

- **Segments.** A turn is several rows: your message; the "Worked for"
  group of a finished turn; each tool line, thinking block, or question;
  each part of an answer's Markdown (blocks of up to 1,200 characters; a
  single larger block stays whole); the footer. The spacing is the turn
  view's (18 pt between turns, 16 or 8 pt between blocks, 10 pt between
  parts of a text, 4 pt above the footer).
- **Exact heights only.** `SegmentHeights` keeps each segment's height by
  ID, content version, width, and text size, for all lists of the app (an
  agent opened again measures nothing). The sizer is a
  `UIHostingController` with the same view as the cell; both round to the
  pixel grid. A cell reports its own height when it changes (an image that
  loads, a group that opens).
- **Open.** The segments of the last 2.5 screens are measured before the
  first layout; the view is at the end in the first frame. The older
  segments are measured from the end up, about 6 ms in each frame, and go
  in above with their exact height (as a page of older rows does). A jump
  to a segment that is not laid yet lays all of them first.
- **One rule, in one place** (`ChatController.applyLayout`). Every change
  (an update, the fill, a cell's height, the insets, rotation) computes the
  frames, then the offset: at the end, keep the end; a sent message under
  the bar, keep it there; else keep the first visible segment where it is.
  The layout's `targetContentOffset(forProposedContentOffset:)` returns the
  same target. During a glide, the glide's start moves with the content,
  and the target is read again on each frame.
- **Motion.** A jump, Latest, First, the status-bar tap, and Send are one
  glide: a display link steps a critically damped spring (0.38 s) to a
  target that it reads on each frame, so it ends on it. No cover, no cut,
  no settle loop. Reduce Motion sets the offset at once.
- **Log** (`-logEngine YES`, `Documents/engine.log`). `ChatCollectionView`
  logs every offset change with its cause. A change that is not ours is
  "UNOWNED", with UIKit's stack. UIKit's clamp for a new content size
  inside our pass is "uikit-clamp in <cause>" (our offset follows in the
  same pass, before the frame shows).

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

### Simulator, the collection engine after phase 1

| Scenario                                       | Result                                                                                                |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Open heavy, 20 cold opens (a new process each) | end in the first frame 20 of 20; last segment visible at every check to 4 s; 0 UNOWNED                |
| Open short (s389), 20 cold opens               | the same: 20 of 20, 0 UNOWNED                                                                         |
| Warm opens (`-openCycle`, both agents ×10)     | the same: 20 of 20, 0 UNOWNED; measuring at open: 0 ms (the cache)                                    |
| Measuring at open (cold, Debug)                | 131–218 ms for the last 2.5 screens; longest segment 36–141 ms                                        |
| Background fill (cold)                         | all segments in 1.3–2.7 s after the open (330–420 ms of measuring)                                    |
| Send (s2, 3 runs)                              | message visible at every check; on its place by 1 s (0.0 pt)                                          |
| Jumps (s2 and heavy, 15 jumps)                 | every one ends at 0.0 pt                                                                              |
| Glides of 41,000–87,000 pt (heavy)             | animated, but 4–6 dropped frames (longest 117–134 ms): each frame needs a new screen of cells         |
| Cell versus sizer                              | equal on the pixel grid, but for 2 text segments of about 890 pt (0.4 pt; the cell's value wins once) |

Not run yet: the device after phase 1 (the iPhone locked before the run;
the Release build of `ios-swift` is back on it), keyboard, 2,000-line
streaming, images, Dynamic Type, rotation, iPad, VoiceOver, 500 rows.

## The blank view

- **Earlier, 9 of 12** opens of s2 logged `BLANK` at "placed": s2's loaded
  page then held its 2,000-line "long" reply, with estimated heights of
  25,000 to 113,000 pt. Later sends pushed that reply out of the first
  page, and s2 had only short turns: 0 of 48. On the device, the
  conversation of s313345 has no giant reply: the open was right.
- **The test that fails on the current list now:** the heavy agent s1808
  (`TEST_RUNNER_AGENT=smith:s1808`, 12 opens): the view ends in the middle
  of a long reply in 12 of 12 opens (3 of 12 already at 2 s). The blank
  counter does not see it: the giant row's frame covers the screen, so
  "a row is in view" is true, though the screen shows the wrong place (or
  nothing, while that row draws). A candidate passes only this test.

## What the migration deletes

In `ConversationView.swift`:

- the placement: `placeAtEnd()`, `settleAtEnd()`, `scrollToBottom()`,
  `jumpToRealEnd()`, `lastRowInView()`, the `positioned` gate and the
  loading cover at open;
- the guards: `offTheRows()`, `guardTheRows()`, `covered` and
  `coveredOffset` (the restore after a pushed page);
- Send: `anchor(_:retry:)`, `updateReserve()` and `reserve`, the room
  spacer, `keepsEndAsKeyboardMoves()`, and `follow()` (its rule moves into
  the controller);
- the jumps: `jump(to:)`, `land(_:token:)`, `endJump(_:)`,
  `nextStop(previous:)`, `place(_:)`, `glide`, the far `scrollToEnd()`
  path with its cover, `jumpToFirst` / `glideToTop`;
- history: `loadOlder(_:)` and `loadGap(_:)` that keep the place by
  tracker frames, `HistoryGap` and `HistoryEdge` (the controller pages);
- `ScrollTracker` (its `Lock`, `holding`, `anchorID`, `anchoring`,
  `stickToEnd`, `jumpToken`, `jumpTarget`, `jumpRowIDs`, `inStack`, the row
  frames, `overshoot`, `endTop`, `guardTask`), and `ScrollViewHandle.swift`
  (`cover()`, `jump`, `follow`, `stopMoving`);
- the debug logs of the old list: `logPlacement`, `logJump`,
  `startJumpLog`, `-logPlacement`, `-logJumps`;
- the prototypes: `InvertedConversationList`, `WindowConversationList`, and
  the `-listEngine` flag (`EngineLog`, `MotionProbe`, and `-autoJumps` stay
  as debug tools of the new list).

## Risks

- **Cells are UIKit's.** SwiftUI's environment does not reach them: the
  controller passes the store, the lightbox, `openURL`, and
  `openAgentPath`. A row view that reads another required value would
  crash in a cell; each row kind needs a check.
- **Text selection and context menus** in `UIHostingConfiguration` cells
  (the bubble's Copy and Edit preview), VoiceOver order across segments,
  and selection across two parts of one answer (it stops at a part's end).
- **Measuring cost.** About 0.13–0.22 s before the first frame of a cold
  open in Debug on the simulator (Release and the device are faster: the
  prototype measured 28 rows in 83 ms on the iPhone). A single giant block
  (a code block or a table of 30,000 characters) is still one segment.
- **Long glides** of 40,000+ pt drop 4–6 frames on the simulator.
- **Sizer versus cell** must stay equal (same view, same environment, same
  pixel rounding); a difference is corrected by the cell's report, by the
  rule.

## Plan (phase 2), in steps that each leave the app working

The old list stays the default until step 6; the new one is behind the
flag (Debug `-listEngine collection`).

1. **History and gaps** in the controller: older pages at the top of what
   is laid, the gap between head and tail, First when the head is not
   loaded. (0.5 day)
2. **Streaming and Auto-Scroll**: the end follows a growing reply when
   Auto-Scroll is on; the pinned message stays when it is off; the room
   shrinks as the reply fills it; Stop and the queue. (0.5 day)
3. **System behavior**: text selection, the bubble's context menu, links
   and file links, VoiceOver (a turn reads in order), the status-bar tap,
   Reduce Motion, Dynamic Type and rotation (the cache's keys), iPad split,
   the keyboard (interactive dismiss keeps the end). (0.75 day)
4. **Giant blocks and long glides**: split a code block or a table over
   about 3,000 characters into parts; cap a glide's visible distance at a
   few screens (the target stays exact). (0.5 day)
5. **The matrix**, on the simulator and the device: opens (cold, warm,
   during a stream), Send (slow, failed), keyboard, a 2,000-line stream,
   jumps, history, row height changes, system behavior, 500 rows
   (hitches, memory). (0.75 day)
6. **Switch and delete**: the new list in all builds; delete the old path
   and the prototypes (the list above); README decisions; a Release build
   on the device. (0.5 day)

About 3.5 days.
