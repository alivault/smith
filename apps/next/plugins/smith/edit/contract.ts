import {
  bool,
  lit,
  method,
  obj,
  opt,
  Server,
  SessionId,
  str,
  union,
} from "@earendil-works/pi-roam/v1"
import { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { smith } from "../plugin.ts"

export const messages = smith.messages(
  {
    en: {
      denied:
        "Editing files requires a Smith owner with session access and Use permission on this machine.",
      unavailable: "This machine is not connected.",
      refused: (why: string) => why,
    },
  },
  "edit"
)
/** The most a file may hold, as much as the viewer shows as text. */
export const most = 1024 * 1024
const at = { machine: MachineId, path: str({ min: 1, max: 4096 }) }

export const FileEdits = smith.remote("file-edits", {
  version: 1,
  params: { session: SessionId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    /** Differs once the file was written, cheap enough to ask often. */
    stamp: method(obj(at), str()),
    open: method(obj(at), obj({ text: str(), version: str() })),
    /**
     * Writes `text`, unless the file is no longer the `version` it was edited
     * from. `over` replaces it whatever it holds now.
     */
    save: method(
      obj({
        ...at,
        text: str({ max: most }),
        version: str(),
        over: opt(bool()),
      }),
      union([
        obj({ kind: lit("saved"), version: str() }),
        obj({ kind: lit("changed") }),
      ])
    ),
  },
})
