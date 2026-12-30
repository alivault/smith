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

const inboxStore = createSmithStore<Inbox>(EMPTY_INBOX)
let lastSources: ReadonlyArray<InboxSource> = []

export function updateInbox(sources: ReadonlyArray<InboxSource>) {
  lastSources = sources
  setStoreState(inboxStore, (inbox) => nextInbox(inbox, sources))
}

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
