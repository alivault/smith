import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { serveCompaction } from "./context/worker.ts"
import { serveLimitsWorker } from "./limits/worker.ts"
import { serveTimers } from "./timers/worker.ts"
import { serveBrowserViewWorker } from "./browser/view/worker.ts"
import { BrowserPool } from "./browser/manager.ts"
import { contribute, untilAborted } from "@earendil-works/pi-roam/v1"
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker"
import { serveWriterWorker } from "./writing/worker.ts"
import { serveQueue } from "./queue/worker.ts"
import { serveNames } from "./naming/worker.ts"
import { smith } from "./plugin.ts"
import { registerProfiles } from "./profiles/worker.ts"
import { serveJobs } from "./jobs/worker.ts"
import { servePromptWorker } from "./prompt/worker.ts"
import { serveBranchWorker } from "./branches/worker.ts"
import { questionTools } from "./questions/worker.ts"
import { defineFacet } from "@earendil-works/pi-roam/v1"
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness"
import { registerTodoTools } from "./todos/worker.ts"

export default defineFacet((host, self) => {
  const pool = new BrowserPool()
  contribute(host, smith.id("agent-browser"), (local) => {
    const worker = local.registry(WorkerRuntime)
    local.onLive(async (ctx) => {
      const { dir, session } = worker.value
      pool.session = session
      // <data>/workers/<session>, checked as where Smith keeps its data.
      const data = dirname(dirname(dir))
      if (existsSync(join(data, ".smith-next")))
        pool.cookies = join(data, "smith-browser-cookies.json")
      const unregister = worker.value.atEnd(async () => pool.shutdown())
      try {
        await untilAborted(ctx)
      } finally {
        unregister()
        pool.shutdown()
      }
    })
  })
  serveBrowserViewWorker(
    host,
    (id, signal) => pool.view(id, signal),
    (id, request, signIn, signal) => pool.control(id, request, signIn, signal)
  )
  serveBranchWorker(host)
  servePromptWorker(host)
  serveWriterWorker(host)
  serveNames(host)
  serveQueue(host)
  serveJobs(host)
  serveCompaction(host)
  serveLimitsWorker(host)
  serveTimers(host)
  questionTools(self)
  self.contribute(HarnessPlugins, [
    registerProfiles(host, self, pool),
    registerTodoTools(host),
  ])
})
