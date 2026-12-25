import {
  bool,
  method,
  obj,
  arr,
  str,
  union,
  lit,
  Server,
  WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

import { ProfileChoice } from "../profiles/contract.ts"
export const Options = smith.remote("start-options", {
  version: 2,
  params: { workspace: WorkspaceId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    presets: method(
      obj({}),
      obj({ web: bool(), presets: arr(obj({ name: str(), base: str() })) })
    ),
    create: method(
      obj({
        location: Location,
        model: ModelChoice,
        private: bool(),
        worktree: bool(),
        profile: union([lit("full"), ProfileChoice]),
      }),
      obj({ workspace: WorkspaceId })
    ),
  },
})
