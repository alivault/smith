import {
  arr,
  method,
  num,
  obj,
  opt,
  Server,
  oneOf,
  str,
  WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { ProviderId } from "@earendil-works/pi-roam/v1/providers"
import { smith } from "../plugin.ts"

/**
 * The subscription limits of a provider that agents use, for the owner: an
 * agent's own (`own`), or those a new agent at a place gets (`new`).
 */
export const ProviderUsage = smith.remote("provider-usage", {
  version: 2,
  params: { workspace: WorkspaceId, agents: oneOf("own", "new") },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    read: method(
      obj({ provider: ProviderId }),
      obj({
        name: str(),
        /** The provider's own page, where it tells an app nothing. */
        page: opt(str()),
        windows: arr(
          obj({
            label: str(),
            used: num(),
            at: opt(num()),
            seconds: opt(num()),
            model: opt(str()),
          })
        ),
      })
    ),
  },
})
