import {
  dismissInboxItems,
  EMPTY_INBOX,
  nextInbox,
  undismissInboxItems,
  type Inbox,
  type InboxSource,
} from "@/features/smith/inbox-model"
import {
  createSmithStore,
  setStoreState,
  useSelector,
} from "@/features/smith/tanstack-store-utils"

/**
 * The state of the inbox: one copy for the window. The agents come from the
 * agent sources of the sidebar (`inbox-feed.tsx`). The store adds only what
 * the agent lists do not have yet: what Done takes away before the server
 * knows it.
 */
const inboxStore = createSmithStore<Inbox>(EMPTY_INBOX)
let lastSources: ReadonlyArray<InboxSource> = []

export function updateInbox(sources: ReadonlyArray<InboxSource>) {
  lastSources = sources
  setStoreState(inboxStore, (inbox) => nextInbox(inbox, sources))
}

/**
 * Done: these agents leave the inbox at once. They come back when `markRead`
 * could not mark them read (it gives false).
 */
export async function dismissFromInbox(
  ids: ReadonlySet<string>,
  markRead: () => Promise<boolean>
) {
  setStoreState(inboxStore, (inbox) => dismissInboxItems(inbox, ids))
  if (await markRead()) return
  setStoreState(inboxStore, (inbox) =>
    nextInbox(undismissInboxItems(inbox, ids), lastSources)
  )
}

/** The agents that need the user, without the one that is on the screen. */
export function useInboxItems() {
  return useSelector(inboxStore, (inbox) => inbox.items)
}
