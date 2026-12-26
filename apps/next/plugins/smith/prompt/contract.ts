import {
  arr,
  bool,
  method,
  num,
  obj,
  opt,
  Server,
  Session,
  SessionId,
  type Static,
  str,
} from "@earendil-works/pi-roam/v1"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { ProviderId } from "@earendil-works/pi-roam/v1/providers"
import { smith } from "../plugin.ts"

/** A named part of the system prompt, in the order the model gets them. */
const Part = obj({ key: str(), text: str(), plugin: opt(str()) })
const Tool = obj({
  name: str(),
  description: str(),
  /** Its JSON schema, as JSON. */
  input: str(),
})
const Prompt = obj({
  /** False: nothing is sent yet, so this is what the first message will send. */
  sent: bool(),
  /** How often a part or a tool changed since. */
  updates: num(),
  parts: arr(Part),
  tools: arr(Tool),
  model: opt(obj({ provider: ProviderId, model: str() })),
})
export type Prompt = Static<typeof Prompt>

/** The provider's own token counts, in the order of the prompt's lists. */
const Counts = obj({
  parts: arr(num()),
  prompt: num(),
  tools: arr(num()),
  /** All tools together, with what the provider adds once for having any. */
  allTools: num(),
})
export type Counts = Static<typeof Counts>

/** The system prompt and tools that an agent has, for its owner. */
export const PromptParts = smith.remote("prompt-parts", {
  version: 1,
  params: { session: SessionId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    read: method(
      // `count`: wait for the provider's counts, where it gives any.
      obj({ conversation: ConversationKey, count: bool() }),
      obj({ prompt: Prompt, counts: opt(Counts) })
    ),
  },
})

export const PromptWorker = smith.remote("prompt-worker", {
  version: 1,
  params: { session: SessionId },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: { read: method(obj({ conversation: ConversationKey }), Prompt) },
})
