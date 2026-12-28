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
 * The state of the inbox: one copy for the window. It holds what the agent
 * lists do not have: the agent that the user opened from the inbox but did
 * not deal with yet, and what Done takes away before the server knows it.
 * The agents come from the agent sources of the sidebar (`inbox-feed.tsx`).
 */
const inboxStore = createSmithStore<Inbox>(EMPTY_INBOX)
let lastSources: ReadonlyArray<InboxSource> = []

export function updateInbox(sources: ReadonlyArray<InboxSource>) {
  lastSources = sources
  setStoreState(inboxStore, (inbox) => nextInbox(inbox, sources))
}

/**
 * Done: these agents leave the inbox at once, also the open one. They come
 * back when `markRead` could not mark them read (it gives false).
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

export function useInboxItems() {
  return useSelector(inboxStore, (inbox) => inbox.items)
}

export function useInboxCount() {
  return useSelector(inboxStore, (inbox) => inbox.count)
}
