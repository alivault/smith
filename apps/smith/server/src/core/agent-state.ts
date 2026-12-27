/**
 * The Agent-panel state provided by features. Each provider reads one part
 * of an agent's state; the core lists them and tells clients when one of
 * their document kinds changes.
 */
import type { Context } from "@earendil-works/chord/context"
import type { JsonValue } from "@earendil-works/chord/json"
import type { ConversationId, DocumentReader } from "@earendil-works/pi-durable"

/** A part of an agent's state that the web client shows in its Agent panel. */
export type StateProvider = {
  key: string
  kinds: readonly string[]
  read(
    reader: DocumentReader,
    conversationId: ConversationId,
    context: Context
  ): Promise<JsonValue | undefined>
}

const providers = new Map<string, StateProvider>()

export function registerState(provider: StateProvider) {
  providers.set(provider.key, provider)
  return () => {
    if (providers.get(provider.key) === provider) providers.delete(provider.key)
  }
}

export function stateProviders(): readonly StateProvider[] {
  return [...providers.values()]
}

export function stateKinds(): Set<string> {
  return new Set([...providers.values()].flatMap((provider) => provider.kinds))
}
