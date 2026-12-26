import {
  bool,
  lit,
  oneOf,
  method,
  obj,
  Server,
  str,
} from "@earendil-works/pi-roam/v1"
import { smith } from "../plugin.ts"

const endpoint = str({ max: 2048 })
const publicKey = str({ max: 90 })
const phone = obj({
  configured: bool(),
  ntfyEnabled: bool(),
  silencePhoneAtComputer: bool(),
  turnDone: bool(),
  needsInput: bool(),
})
export const TestPhone = obj({
  channel: oneOf("browser", "ntfy"),
  confirmed: lit(true),
})
export const SetPhone = obj({
  setting: oneOf(
    "silencePhoneAtComputer",
    "ntfyEnabled",
    "turnDone",
    "needsInput"
  ),
  value: bool(),
})
export const Push = smith.remote("push", {
  version: 2,
  params: {},
  state: {},
  admission: obj({}),
  hostAddress: () => Server(),
  methods: {
    phone: method(obj({}), phone),
    setPhone: method(SetPhone, phone),
    testPhone: method(TestPhone, obj({ accepted: bool() })),
    status: method(
      obj({ endpoint }),
      obj({ publicKey, enabled: bool(), registered: bool() })
    ),
    prepare: method(obj({}), obj({ publicKey })),
    enable: method(
      obj({
        endpoint,
        publicKey,
        p256dh: str({ max: 90 }),
        auth: str({ max: 24 }),
      })
    ),
    disable: method(obj({})),
  },
})
