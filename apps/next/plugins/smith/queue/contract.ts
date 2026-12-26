import {
  arr,
  int,
  method,
  nul,
  obj,
  oneOf,
  Session,
  SessionId,
  str,
  union,
} from "@earendil-works/pi-roam/v1"
import { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

const item = int({ min: 1, max: Number.MAX_SAFE_INTEGER })

/** The messages that wait for the agent, in the order it takes them. */
export const Queue = smith.remote("queue", {
  version: 1,
  params: { session: SessionId, conversation: ConversationKey },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: {
    /**
     * Puts the caller's own message before another one, or after all that wait
     * the same way. "changed": one of them does not wait any more.
     */
    move: method(
      obj({
        item,
        before: union([item, nul()]),
        mode: oneOf("steer", "followUp"),
      }),
      oneOf("moved", "changed")
    ),
    /**
     * The caller is editing their own message: the agent doesn't take it, nor
     * what waits behind it. Ends by itself when it is not asked again.
     */
    hold: method(obj({ item }), oneOf("held", "changed")),
    /**
     * Gives it other words, in its place, and ends the hold. A number is one of
     * its mentions, by its place among them. An object is a picture that was
     * put on the machine for it. Null leaves it as it was.
     */
    edit: method(
      obj({
        item,
        parts: union([
          arr(
            union([
              str(),
              int({ min: 0, max: 1000 }),
              obj({
                machine: MachineId,
                path: str({ min: 1, max: 4096 }),
                label: str({ min: 1, max: 1000 }),
              }),
            ]),
            { max: 2001 }
          ),
          nul(),
        ]),
      }),
      oneOf("edited", "changed")
    ),
  },
  ticks: { send: { gives: ["move", "hold", "edit"] } },
})
