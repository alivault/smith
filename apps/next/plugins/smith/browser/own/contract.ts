import {
  arr,
  bool,
  int,
  method,
  lit,
  union,
  obj,
  opt,
  Server,
  SessionId,
  str,
} from "@earendil-works/pi-roam/v1"
import { smith } from "../../plugin.ts"

export const messages = smith.messages(
  {
    en: {
      denied: "Only an owner of this Smith can change this.",
      refused: (why: string) => why,
    },
  },
  "own-browser"
)
const id = str({ min: 1, max: 200 })
const profile = obj({ id: str(), browserName: str(), name: str() })
const target = { extension: id, number: int({ min: 1 }), at: int({ min: 1 }) }
export const BrowserSettings = smith.remote("browser-settings", {
  version: 2,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    status: method(
      obj({}),
      obj({
        extensions: arr(
          obj({
            id: str(),
            name: str(),
            since: int(),
            seen: opt(int()),
            connected: bool(),
            remote: bool(),
          })
        ),
        shares: arr(obj({ id: str(), title: str(), agent: opt(str()) })),
        asking: arr(
          obj({ title: str(), reason: str(), number: int(), at: int() })
        ),
        /** The cookies agents have, if a person gave them any. */
        cookies: opt(obj({ from: str(), at: int(), sites: arr(str()) })),
      })
    ),
    remote: method(
      union([
        obj({
          ...target,
          action: lit("pair"),
          code: str({ pattern: "^[0-9]{8}$" }),
        }),
        obj({ ...target, action: lit("list") }),
        obj({ ...target, action: lit("share"), tabId: id }),
      ]),
      arr(obj({ id, title: str(), origin: str() }))
    ),
    code: method(
      obj({}),
      obj({ code: str(), until: int(), address: str(), folder: str() })
    ),
    forget: method(obj({ id })),
    stop: method(obj({ id })),
    profiles: method(obj({}), arr(profile)),
    sites: method(
      obj({ profile: id }),
      obj({
        sites: arr(obj({ domain: str(), count: int(), tag: opt(str()) })),
        warning: opt(str()),
      })
    ),
    take: method(
      obj({
        profile: id,
        sites: arr(str({ min: 1, max: 253 }), { min: 1, max: 500 }),
      }),
      obj({ count: int() })
    ),
    drop: method(obj({})),
  },
})
/** For an agent's worker: a tab a person shares with it. */
export const OwnTab = smith.remote("own-tab", {
  version: 1,
  params: { session: SessionId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    ask: method(
      obj({ reason: str({ min: 1, max: 500 }) }),
      obj({ address: str(), title: str(), url: str() })
    ),
  },
})
