import {
  arr,
  int,
  method,
  obj,
  Server,
  Session,
  SessionId,
  str,
} from "@earendil-works/pi-roam/v1"
import { Location } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

export const messages = smith.messages(
  {
    en: {
      denied:
        "Only a Smith owner with access to this session and Use permission on its machine can do this.",
      unavailable: "This machine is not connected.",
      refused: (why: string) => why,
    },
  },
  "writing"
)
const path = str({ min: 1, max: 4096 })

/** Drafts a person reads and changes before anything is made of them. */
export const Writer = smith.remote("writer", {
  version: 1,
  params: { session: SessionId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    commit: method(
      obj({ at: Location, paths: arr(path, { min: 1, max: 1000 }) }),
      obj({ title: str() })
    ),
    pull: method(
      obj({ at: Location, base: str({ min: 1, max: 250 }) }),
      obj({ title: str(), body: str() })
    ),
  },
})
/** One answer of the agent's own model. Only the server may ask. */
export const WriterWorker = smith.remote("writer-worker", {
  version: 1,
  params: { session: SessionId },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: {
    complete: method(
      obj({
        prompt: str({ min: 1, max: 40000 }),
        tokens: int({ min: 1, max: 8000 }),
      }),
      obj({ text: str(), error: str() })
    ),
  },
})
