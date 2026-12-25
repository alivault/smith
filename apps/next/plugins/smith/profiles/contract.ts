import {
  method,
  opt,
  obj,
  oneOf,
  Session,
  Server,
  SessionId,
  type Static,
  str,
} from "@earendil-works/pi-roam/v1"
import { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { smith } from "../plugin.ts"

const fields = {
  name: oneOf("builder", "read-only", "reviewer", "researcher"),
  folder: str({ min: 1, max: 4096 }),
  machine: MachineId,
}
export const Binding = obj(fields)
export const ProfileChoice = str({
  min: 1,
  max: 55,
  pattern:
    "^(?:builder|read-only|reviewer|researcher|researcher-web|preset:[a-z][a-z0-9-]{0,47})$",
})
export const Assignment = obj({
  ...fields,
  snapshot: opt(str({ min: 1, max: 16384 })),
})
export type Binding = Static<typeof Binding>
export const inspect = method(
  obj({}),
  obj({
    preset: opt(str({ min: 1, max: 48 })),
    name: oneOf(
      "full",
      "unbound",
      "builder",
      "read-only",
      "reviewer",
      "researcher",
      "researcher-web"
    ),
  })
)
export const ProfileInfo = smith.remote("profile-info", {
  version: 1,
  params: { session: SessionId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: { inspect },
})
export const Profile = smith.remote("profile", {
  version: 2,
  params: { session: SessionId },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: {
    bind: method(Assignment),
    inspect,
    /** What a copy of this agent must be bound to as well. */
    assignment: method(obj({}), obj({ assignment: opt(Assignment) })),
  },
})
