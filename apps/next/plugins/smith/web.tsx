import { registerContext } from "./context/index.tsx"
import { registerLimits } from "./limits/index.tsx"
import { registerTimers } from "./timers/index.tsx"
import { registerMachines } from "./machines/index.tsx"
import { registerHelp } from "./help/index.tsx"
import { registerBrowserView } from "./browser/view/index.tsx"
import { registerArchive } from "./archive/index.tsx"
import { registerJobs } from "./jobs/index.tsx"
import { registerBranches } from "./branches/index.tsx"
import { browserWords, registerBrowserCard } from "./browser/card.ts"
import { registerFileRemarks } from "./edit/comment.tsx"
import { registerBranchDraft } from "./branches/draft.tsx"
import { registerQuestions } from "./questions/web.tsx"
import { registerTodos } from "./todos/index.tsx"
import { registerShortcuts } from "./shortcuts.ts"
import { registerHistory } from "./history/index.tsx"
import { registerNotifications } from "./notifications/index.tsx"
import { registerAgent } from "./agent/index.tsx"
import { registerGitHub } from "./github/index.tsx"
import { registerAppearance } from "./appearance/index.tsx"
import { registerPreview } from "./preview/index.tsx"
import { registerSettings } from "./settings/index.tsx"
import { registerRail } from "./rail/index.tsx"
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript"
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1"

export default defineFacet((_host, self) => {
  const jumps = registerAppearance(self)
  registerBranchDraft(self)
  registerFileRemarks(self)
  registerBrowserCard(self)
  const rail = registerRail(self)
  const panes = [
    registerAgent(self),
    registerJobs(self),
    registerTimers(self),
    registerArchive(self),
    registerPreview(self),
    registerBrowserView(self),
    registerGitHub(self),
    registerHistory(self),
    registerBranches(self),
    registerTodos(self),
  ]
  self.contribute(
    SessionParts,
    panes.map((pane) => pane.part)
  )
  const notices = registerNotifications(self)
  self.contribute(Translations, [
    ...registerQuestions(self),
    ...registerHelp(self),
    ...registerSettings(self),
    ...registerContext(self),
    ...registerLimits(self),
    ...registerMachines(self),
    ...registerShortcuts(self),
    ...rail,
    ...jumps,
    ...notices,
    ...browserWords,
    ...panes.flatMap((pane) => pane.translations),
  ])
})
