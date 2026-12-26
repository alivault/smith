import { serveFind } from "./find/server.ts"
import { serveSSH } from "./preview/server.ts"
import { serveOrder } from "./rail/server.ts"
import { serveContext } from "./context/server.ts"
import { serveLimits } from "./limits/server.ts"
import { serveResources } from "./resources/server.ts"
import { serveUsage } from "./usage/server.ts"
import { serveTimerPane } from "./timers/server.ts"
import { serveProfileInfo } from "./profiles/server.ts"
import { serveBrowserView } from "./browser/view/server.ts"
import { serveArchive } from "./archive/server.ts"
import { serveJobPane } from "./jobs/server.ts"
import { serveStart } from "./start/server.ts"
import { serveNotifications } from "./notifications/server.ts"
import { servePrompt } from "./prompt/server.ts"
import { serveBranches } from "./branches/server.ts"
import { serveImport } from "./import/server.ts"
import { serveControl } from "./control/server.ts"
import { serveQuestions } from "./questions/server.ts"
import { serveHistory } from "./history/server.ts"
import { serveGitHub } from "./github/server.ts"
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1"
import { CodingApp } from "@earendil-works/pi-roam/v1/coding"
import { NotificationSessions } from "./notifications/sessions.ts"
import {
  Things,
  Http,
  serveSelections,
} from "@earendil-works/pi-roam/v1/server"
import { serveFileEdits } from "./edit/server.ts"
import { serveWriter } from "./writing/server.ts"
import { serveOwnBrowser } from "./browser/own/server.ts"
import { smith } from "./plugin.ts"

export default defineFacet((host, self) => {
  serveQuestions(host, self)
  serveControl(host)
  serveFind(host)
  serveSSH(host)
  serveOrder(host)
  serveImport(host)
  serveContext(host)
  serveLimits(host)
  serveUsage(host)
  serveResources(host)
  serveJobPane(host)
  serveTimerPane(host)
  serveArchive(host)
  serveStart(host)
  serveProfileInfo(host)
  serveBrowserView(host)
  serveOwnBrowser(host)
  serveNotifications(host)
  serveBranches(host)
  servePrompt(host)
  serveGitHub(host)
  serveHistory(host)
  serveFileEdits(host)
  serveWriter(host)
  serveSelections(host, [NotificationSessions])
  // The browser pane embeds user-selected HTTPS apps and local development
  // servers. Other documents and all scripts keep the runtime policy.
  contribute(host, smith.id("preview-policy"), (self) =>
    self.contribute(Http, {
      csp: {
        "frame-src": ["https:", "http://localhost:*", "http://127.0.0.1:*"],
      },
    })
  )
  // The native Coding app owns routing, pane state and session lifetimes. Only
  // offer a home on a new installation; never overwrite an owner's choice.
  contribute(host, smith.id("startup"), (self) => {
    self.onLive(async (ctx) => {
      const things = await ctx.get(Things, {})
      await things.offerDefaultApp({ app: CodingApp }, ctx)
    })
  })
})
