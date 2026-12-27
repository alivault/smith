import type {
  ArchivedRow,
  Context,
  WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { CodingApp } from "@earendil-works/pi-roam/v1/coding"
import {
  ErrorLine,
  plugin,
  useAction,
  useArchived,
} from "@earendil-works/pi-roam/v1/web"
import { useEffect, useRef, useState } from "react"
import styles from "./rail.module.css"

// Roam's own rows, which restore and delete (lib/conversation-patch.mjs).
const Rows = plugin("pi.coding").component<{
  root: WorkspaceId
  rows: readonly ArchivedRow[]
  more: ((ctx: Context) => Promise<null>) | undefined
}>("smith-archived-rows")
const screen = { screen: CodingApp } as const
/** Pages read at most for one press, where few of their rows belong here. */
const most = 8

/**
 * What is archived right in a place, the newest first. Pressing one restores
 * and opens it. `whole`: says so when nothing is archived below it either.
 */
export function Archived({
  place,
  whole = false,
}: {
  place: WorkspaceId
  whole?: boolean
}) {
  const list = useArchived(place, screen)
  const { run, pending, error } = useAction()
  const [wanted, want] = useState(1)
  const pages = useRef(0)
  const ready = list.kind === "ready" ? list : undefined
  // The list of a place has everything below it.
  const rows = ready?.rows.filter((row) => row.parent === place) ?? []
  const more = ready?.moreAfter ? ready.more : undefined
  const short = rows.length < wanted
  const read = ready?.rows.length
  useEffect(() => {
    if (!short || !more || pending || pages.current >= most) return
    pages.current++
    run(more)
  }, [short, more, pending, read, run])
  if (list.kind === "failed") return <ErrorLine text={list.error} />
  if (!ready) return null
  if (!rows.length && !more)
    return whole && !ready.rows.length ? (
      <p className="m-0 px-2 py-2 text-sm text-muted-foreground">
        Nothing archived
      </p>
    ) : null
  return (
    <div className={styles.archived} data-smith-archived="">
      <Rows
        root={place}
        rows={rows}
        more={
          more &&
          ((ctx) => {
            pages.current = 0
            want(rows.length + 1)
            return more(ctx)
          })
        }
      />
      {error && <ErrorLine text={error} />}
    </div>
  )
}
