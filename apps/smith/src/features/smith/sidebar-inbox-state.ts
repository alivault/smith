import {
  dismissInboxItems,
  EMPTY_INBOX,
  nextInbox,
  undismissInboxItems,
  type Inbox,
  type InboxSource,
} from "@/features/smith/sidebar-inbox-model"
import {
  createSmithStore,
  setStoreState,
  useSelector,
} from "@/features/smith/tanstack-store-utils"

/**
 * The state of the inbox: one copy for the window. It holds what the agent
 * lists do not have: the agent that the user opened from the inbox but did
 * not deal with yet, and whether the list shows. The agents come from the
 * agent sources of the sidebar (`InboxFeed` in `sidebar-inbox.tsx`).
 */
const inboxStore = createSmithStore<Inbox>(EMPTY_INBOX)
const inboxOpenStore = createSmithStore(false)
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

export function useInboxOpen() {
  return useSelector(inboxOpenStore, (open) => open)
}

export function setInboxOpen(open: boolean) {
  setStoreState(inboxOpenStore, open)
}

export function toggleInbox() {
  setStoreState(inboxOpenStore, (open) => !open)
}
