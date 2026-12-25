import { arr, str } from "@earendil-works/pi-roam/v1"
import {
  componentOf,
  plugin,
  useNarrowViewport,
  usePageSlot,
} from "@earendil-works/pi-roam/v1/web"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { Button } from "../ui/button.tsx"
import { Surface, SurfaceClose, SurfaceTitle } from "../ui/dialog.tsx"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CheckIcon,
  SearchIcon,
} from "../ui/icons.ts"
import { cn } from "../ui/utils.ts"
import {
  type Group,
  labelled,
  type Model,
  mostRecent,
  recentRows,
  type Row,
} from "./list.ts"

type Props = {
  groups: readonly Group[]
  /** What the host's search found for the last query. */
  found: readonly Model[]
  searching: boolean
  offered: boolean
  selected: Model | null
  onQuery: (query: string) => void
  onPick: (model: Model) => void
  none: { chosen: boolean; pick: () => void } | undefined
  add: (() => void) | undefined
  onClose: (picked: boolean) => void
}
const web = plugin("alivault.smith")
// From lib/conversation-patch.mjs, wherever the host lets a model be chosen.
const Token = web.component<Props>("models")
const recentModels = web.pageSlot<readonly string[]>("recent-models", {
  initial: [],
  stored: { version: 1, schema: arr(str()) },
})

type Option =
  | { id: string; row: Row; provider?: undefined }
  | { id: string; provider: Group; row?: undefined }

export function Models(props: Props) {
  const { groups, found, searching, offered, selected, none, add } = props
  const narrow = useNarrowViewport()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [saved, save] = usePageSlot(recentModels, "")
  const [query, setQuery] = useState("")
  const lists = useMemo(
    () => new Map(groups.map((each) => [each.provider, labelled(each.models)])),
    [groups]
  )
  const all = useMemo(() => [...lists.values()].flat(), [lists])
  const recent = recentRows(all, selected?.key, saved)
  const [provider, setProvider] = useState(
    () => selected?.provider ?? recent[0]?.model.provider ?? groups[0]?.provider
  )
  // A phone shows one column: the providers, or one provider's models.
  const [inside, setInside] = useState(false)
  const [active, setActive] = useState<string>()
  const group = groups.find((each) => each.provider === provider) ?? groups[0]

  const left: Option[] = [
    ...recent.map((row) => ({ id: `recent:${row.model.key}`, row })),
    ...groups.map((each) => ({
      id: `provider:${each.provider}`,
      provider: each,
    })),
  ]
  const right: Option[] = (group ? lists.get(group.provider)! : []).map(
    (row) => ({ id: row.model.key, row })
  )
  const hits: Option[] = useMemo(() => {
    const byKey = new Map(all.map((row) => [row.model.key, row]))
    return found.flatMap(({ key }) => {
      const row = byKey.get(key)
      return row ? [{ id: key, row }] : []
    })
  }, [all, found])
  const columns = searching
    ? [hits]
    : narrow
      ? [inside ? right : left]
      : [left, right]
  const column =
    columns.find((each) => each.some((option) => option.id === active)) ??
    columns[0]!
  const now = column.find((option) => option.id === active) ?? column[0]

  const reveal = (id: string | undefined) => setActive(id)
  useEffect(() => {
    document
      .getElementById(`${id}-${now?.id}`)
      ?.scrollIntoView({ block: "nearest" })
  }, [id, now?.id])
  // The chosen model is in sight in its provider's list from the start.
  useEffect(() => {
    if (selected)
      document
        .getElementById(`${id}-${selected.key}`)
        ?.scrollIntoView({ block: "center" })
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const close = (picked: boolean) => props.onClose(picked)
  function enter(next: Group) {
    setProvider(next.provider)
    setInside(true)
    const rows = lists.get(next.provider)!
    const start =
      rows.find(({ model }) => model.key === selected?.key) ?? rows[0]
    reveal(start?.model.key)
  }
  function back() {
    setInside(false)
    reveal(`provider:${group?.provider}`)
  }
  function choose(option: Option | undefined) {
    if (option?.provider) return enter(option.provider)
    if (!option?.row) return
    const { model } = option.row
    save(
      [model.key, ...saved.filter((key) => key !== model.key)].slice(
        0,
        mostRecent
      )
    )
    props.onPick(model)
    close(true)
  }
  function step(by: number) {
    const at = now ? column.indexOf(now) : -1
    const next = column[(at + by + column.length) % column.length]
    reveal(next?.id)
    if (!narrow && next?.provider) setProvider(next.provider.provider)
  }
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (move) step(move)
    else if (event.key === "Enter") choose(now)
    else if (!query && event.key === "ArrowRight" && now?.provider)
      enter(now.provider)
    else if (
      !query &&
      event.key === "ArrowLeft" &&
      column === right &&
      column !== left
    )
      back()
    else return
    event.preventDefault()
  }

  const item = (option: Option) => {
    const { row, provider: into } = option
    const shortcut = option.id.startsWith("recent:")
    const chosen = row?.model.key === selected?.key
    // Two providers can offer a model of the same name.
    const where =
      row &&
      (searching ||
        (shortcut &&
          all.some(
            (each) =>
              each.label === row.label &&
              each.model.provider !== row.model.provider
          )))
        ? row.model.providerLabel
        : undefined
    return (
      <div
        key={option.id}
        id={`${id}-${option.id}`}
        role="option"
        aria-selected={into ? false : chosen}
        data-active={option.id === now?.id || undefined}
        data-open={
          (!narrow && into && into.provider === group?.provider) || undefined
        }
        {...(row ? { "data-providers-model": row.model.info.model } : {})}
        className="flex min-h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm select-none pointer-coarse:min-h-11 data-open:bg-muted data-active:bg-muted"
        onPointerMove={(event) => {
          if (event.pointerType !== "mouse" || option.id === active) return
          reveal(option.id)
        }}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => choose(option)}
      >
        <span className="min-w-0 truncate">
          {into ? into.providerLabel : row!.label}
          {row?.detail && (
            <span className="text-muted-foreground"> · {row.detail}</span>
          )}
        </span>
        {where && (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {where}
          </span>
        )}
        <span className="flex-1" />
        {into ? (
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          chosen && (
            <CheckIcon data-providers-check="" className="size-4 shrink-0" />
          )
        )}
      </div>
    )
  }
  const heading = (text: string) => (
    <div className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
      {text}
    </div>
  )
  const pane = "min-h-0 overflow-y-auto overscroll-contain p-1"
  return (
    <Surface
      onClose={() => close(false)}
      phone="full"
      className="max-w-[min(36rem,calc(100vw-2rem))] overflow-hidden"
      // On a touch screen that would raise the keyboard over the list.
      initialFocus={matchMedia("(pointer: coarse)").matches ? list : input}
      data={{ "data-providers-models": "" }}
    >
      <SurfaceTitle className={cn(!narrow && "sr-only", "px-4 pt-3 pb-1")}>
        Model
      </SurfaceTitle>
      {!offered ? (
        <div
          data-providers-no-models=""
          className="flex flex-col items-center gap-3 px-6 py-10 text-center text-muted-foreground"
        >
          No models here yet. Connect a provider first.
          {add && (
            <Button
              variant="outline"
              data-providers-add-provider=""
              onClick={add}
            >
              Add a provider
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-1 p-2">
            <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-muted px-2.5 pointer-coarse:h-11">
              <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
              <input
                ref={input}
                data-providers-search=""
                role="combobox"
                aria-label="Search models"
                aria-expanded="true"
                aria-controls={`${id}-list`}
                aria-activedescendant={now ? `${id}-${now.id}` : undefined}
                placeholder="Search models"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-base outline-none placeholder:text-muted-foreground md:text-sm"
                value={query}
                onChange={(event) => {
                  const next = event.currentTarget.value
                  setQuery(next)
                  props.onQuery(next)
                  setInside(false)
                  reveal(undefined)
                }}
                onKeyDown={onKeyDown}
              />
            </label>
            {narrow && <SurfaceClose onClick={() => close(false)} />}
          </div>
          {none && !searching && (
            <button
              type="button"
              data-providers-no-model=""
              className="mx-1 flex min-h-8 cursor-pointer items-center rounded-lg border-0 bg-transparent px-2 text-start font-[inherit] text-sm text-foreground hover:bg-muted pointer-coarse:min-h-11"
              onClick={() => {
                none.pick()
                close(true)
              }}
            >
              <span className="flex-1">No model</span>
              {none.chosen && <CheckIcon className="size-4" />}
            </button>
          )}
          {narrow && inside && !searching && (
            <button
              type="button"
              className="mx-1 flex min-h-11 cursor-pointer items-center gap-1 border-0 bg-transparent px-2 font-[inherit] text-sm font-medium text-foreground"
              onClick={back}
            >
              <ChevronLeftIcon className="size-4" />
              {group?.providerLabel}
            </button>
          )}
          <div
            ref={list}
            tabIndex={-1}
            id={`${id}-list`}
            role="listbox"
            aria-label="Models"
            className={cn(
              "min-h-0 border-t border-border outline-none",
              narrow ? "flex-1 overflow-y-auto" : "h-[min(60vh,26rem)]",
              !narrow && !searching && "grid grid-cols-[42%_58%]"
            )}
          >
            {searching ? (
              <div className={cn(pane, "h-full")}>
                {hits.map(item)}
                {!hits.length && (
                  <p className="m-0 py-8 text-center text-muted-foreground">
                    No models match your search.
                  </p>
                )}
              </div>
            ) : (
              <>
                {!(narrow && inside) && (
                  <div
                    className={cn(pane, !narrow && "border-e border-border")}
                  >
                    {recent.length > 0 && heading("Recently used")}
                    {left.filter(({ row }) => row).map(item)}
                    {heading("Providers")}
                    {left.filter(({ provider }) => provider).map(item)}
                  </div>
                )}
                {(!narrow || inside) && (
                  <div className={pane} data-providers-group={group?.provider}>
                    {!narrow && heading(group?.providerLabel ?? "")}
                    {right.map(item)}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </Surface>
  )
}
export const models = componentOf(Token, Models)
