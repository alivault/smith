import type {
  FacetHost,
  FacetSelf,
  PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import { switchesValue } from "@earendil-works/pi-roam/v1/harness"
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server"
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness"
import { smith } from "../plugin.ts"
import { Ask, QuestionTools, switches } from "./contract.ts"

const settings = smith.thingValue(
  QuestionTools,
  "question-switches",
  switchesValue(switches)
)

export function serveQuestions(
  host: FacetHost<PiRoamPrincipal>,
  self: FacetSelf
) {
  serveRequestTypes(self, [Ask])
  serveToolSwitches(host, QuestionTools, switches, settings)
}
