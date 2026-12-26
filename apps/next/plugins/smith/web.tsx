import { registerFind } from "./find/index.tsx"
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
import { registerDrafts } from "./composer/drafts.tsx"
import { registerQuestions } from "./questions/web.tsx"
import { registerTodos } from "./todos/index.tsx"
import { registerShortcuts } from "./shortcuts.ts"
import { commitPart } from "./history/commit.tsx"
import { messages as gitWords } from "./history/contract.ts"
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
  registerDrafts(self)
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
    registerBranches(self),
    registerTodos(self),
  ]
  self.contribute(SessionParts, [...panes.map((pane) => pane.part), commitPart])
  const notices = registerNotifications(self)
  self.contribute(Translations, [
    ...registerQuestions(self),
    ...registerHelp(self),
    ...registerSettings(self),
    ...registerContext(self),
    ...registerLimits(self),
    ...registerFind(self),
    ...registerMachines(self),
    ...registerShortcuts(self),
    ...gitWords.translations,
    ...rail,
    ...jumps,
    ...notices,
    ...browserWords,
    ...panes.flatMap((pane) => pane.translations),
  ])
})
