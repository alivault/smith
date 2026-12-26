import {
  arr,
  bool,
  bytes,
  int,
  num,
  oneOf,
  method,
  nul,
  obj,
  opt,
  Server,
  Session,
  SessionId,
  type Static,
  str,
} from "@earendil-works/pi-roam/v1"
import { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../../plugin.ts"

const scope = {
  session: SessionId,
  conversation: ConversationKey,
  machine: MachineId,
}
export type Scope = {
  session: SessionId
  conversation: ConversationKey
  machine: MachineId
}
export const View = oneOf("Fit", "Phone", "Tablet", "Desktop")
const px = int({ min: 1, max: 4000 })
/** The browser of a conversation, as the pane shows it. */
const live = obj({
  open: bool(),
  /** A tab of the person's own Chrome: they see it there. */
  shared: opt(bool()),
  tabs: arr(obj({ id: str(), url: str(), title: str() })),
  active: opt(str()),
  loading: bool(),
  cursor: opt(str()),
  view: opt(obj({ name: View, width: px, height: px })),
  problem: opt(str()),
  /** The page asks for files. */
  files: opt(obj({ multiple: bool() })),
})
export type Live = Static<typeof live>

/** What a person did. Places are in the page's own pixels. */
export const Event = obj({
  type: oneOf(
    "look",
    "navigate",
    "back",
    "forward",
    "reload",
    "switch",
    "close",
    "end",
    "move",
    "down",
    "up",
    "wheel",
    "key",
    "text",
    "files"
  ),
  x: opt(num()),
  y: opt(num()),
  dx: opt(num()),
  dy: opt(num()),
  button: opt(oneOf("left", "right", "middle")),
  count: opt(int({ min: 1, max: 3 })),
  /** As Playwright names it, such as `ControlOrMeta+a`. */
  key: opt(str({ min: 1, max: 60 })),
  text: opt(str({ max: 1_000_000 })),
  url: opt(str({ min: 1, max: 4096 })),
  fresh: opt(bool()),
  id: opt(str({ max: 20 })),
  name: opt(View),
  width: opt(px),
  height: opt(px),
  pixels: opt(int({ min: 1, max: 2 })),
  dark: opt(bool()),
  files: opt(
    arr(
      obj({
        name: str({ max: 300 }),
        mime: str({ max: 200 }),
        data: str(),
      })
    )
  ),
})
export type Event = Static<typeof Event>

const methods = {
  /** Answers when there is something new. */
  next: method(
    obj({ version: opt(int()), picture: opt(int()) }),
    obj({
      version: int(),
      state: live,
      picture: opt(
        obj({
          seq: int(),
          jpeg: bytes(),
          /** The page, which is in the corner of the picture. */
          width: px,
          height: px,
          /** The whole picture. */
          across: num(),
          down: num(),
        })
      ),
    })
  ),
  act: method(obj({ events: arr(Event) }), nul()),
  /** The text that is selected in the page. */
  copy: method(obj({ cut: bool() }), str()),
}
export const BrowserPane = smith.remote(
  "live-browser-pane",
  {
    version: 2,
    params: scope,
    hostAddress: () => Server(),
    admission: obj({}),
    state: {},
    methods,
  },
  { linger: false }
)
export const BrowserWorker = smith.remote(
  "live-browser-worker",
  {
    version: 2,
    params: scope,
    hostAddress: ({ session }) => Session({ session }),
    admission: obj({}),
    state: {},
    methods,
  },
  { linger: false }
)
