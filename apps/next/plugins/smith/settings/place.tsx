import {
  type KindName,
  type ManagedRow,
  mayMake,
  Pi,
  sessionOf,
  type ThingId,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { Machine } from "@earendil-works/pi-roam/v1/environments"
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt"
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers"
import {
  AddThing,
  overrideStateOf,
  PiSettings,
  plugin,
  Share,
  useAction,
  useKindGrouping,
  useKindIcon,
  useLinks,
  useLocate,
  useManagedThings,
  useMessageText,
  useMe,
  useNames,
  useRegistry,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web"
import {
  isConfiguration,
  type ListKind,
  ThingPages,
} from "@earendil-works/pi-roam/v1/web/kit"
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import { SessionLocation } from "@earendil-works/pi-roam/v1/web/sessions"
import { ThingSettingsPane } from "@earendil-works/pi-roam/v1/web/things"
import { type ReactNode, useMemo, useState } from "react"
import { MachinesSettings } from "../machines/index.tsx"
import { UsageSettings } from "../usage/index.tsx"
import { Badge } from "../ui/badge.tsx"
import { Button } from "../ui/button.tsx"
import { ChevronRightIcon, PlusIcon } from "../ui/icons.ts"
import {
  ChoiceRow,
  ErrorLine,
  InputRow,
  RowHeading,
  RowList,
  RowNote,
  SwitchRow,
  ValueRow,
} from "../ui/rows.tsx"
import { BrowserRows } from "../browser/own/rows.tsx"
import { type CategoryId, categories, categoryOf } from "./categories.ts"

// From lib/settings-patch.mjs. Nothing is drawn if the runtime lacks it.
const PlaceParts = plugin("pi.things").component<{
  workspace: WorkspaceId
  part: "general" | "people"
}>("smith-place")

export type Item = {
  row: ManagedRow
  name: string
  kind: string
  category: CategoryId
  /** Listed though another one of its kind applies here. */
  idle: boolean
}
const serverWide = new Set<CategoryId>(["network", "secrets", "backup"])
const none: readonly KindName[] = []
/** The items of a page that shows them whole, in the order they are read. */
const sections = [
  "pi.sessions.defaults",
  "alivault.smith.context",
  "alivault.smith.limits",
]
const forAgents: readonly string[] = [
  "pi.sessions.defaults",
  "pi.sessions.agent",
]
const noActions = { move: false, hide: false }

/** A place's settings items by category, and which categories it has. */
export function usePlace(workspace: WorkspaceId) {
  const listed = useManagedThings(workspace)
  const grouping = useKindGrouping()
  const pages = useRegistry(ThingPages)
  const names = useNames()
  const place = useWorkspace(workspace, ["info", "makes"])
  const me = useMe()
  const owner = me?.kind === "person" && me.owner
  const held = place.kind === "ready" ? place.held : undefined
  const info = held?.data.info
  const agent = info?.present === true && info.kind === SessionWorkspace.name
  const rows = listed.kind === "ready" ? listed.rows : undefined
  const items = useMemo(() => {
    if (!rows || !grouping || !pages) return
    // One of an override kind applies at a place. Show that one, and one living
    // here that does not apply, as the host's own list does.
    const hiddenBy = new Map<ThingId, boolean>()
    for (const kind of new Set(rows.map((row) => row.kind))) {
      if (!grouping.override(kind)) continue
      const { inEffect, mine } = overrideStateOf(rows, kind, none, noActions)
      for (const row of rows)
        if (row.kind === kind && row.thing !== inEffect?.thing)
          hiddenBy.set(row.thing, row.thing !== mine?.thing)
    }
    return (
      rows
        .filter((row) => !hiddenBy.get(row.thing))
        // An agent's page has no use for what new agents start with, and its
        // own model is in the message box, its folder on General.
        .filter(({ kind }) => !agent || !forAgents.includes(kind))
        .map((row): Item => {
          const group = grouping.groupOf(row.kind)
          return {
            row,
            // The host stored its own name for this one when it made it.
            name:
              row.name === "Session defaults"
                ? names.kind(row.kind)
                : names.thing(row.kind, row.name),
            kind: names.kind(row.kind),
            idle: hiddenBy.has(row.thing),
            category: categoryOf(
              row.kind,
              group.key,
              isConfiguration(pages.get(row.kind)?.value)
            ),
          }
        })
        .sort((a, b) => a.name.localeCompare(b.name))
    )
  }, [rows, grouping, pages, names, agent])
  const pi = info?.present ? info.parent === null : false
  const shown = useMemo(() => {
    // A project or an agent only lists the server's own pages if it has some.
    const used = new Set(
      items
        ?.filter(
          ({ category, row }) =>
            pi || row.from === null || !serverWide.has(category)
        )
        .map((item) => item.category)
    )
    const shown = categories.filter(({ id }) => {
      if (id === "plugins" || id === "browser") return pi && owner
      if (id === "general" || id === "access") return true
      return used.has(id) || (id === "models" && pi)
    })
    return shown.map((category) =>
      agent && category.id === "defaults"
        ? {
            ...category,
            title: "Context and subagents",
            description:
              "When this agent compacts, and how many helpers it has.",
          }
        : category
    )
  }, [items, pi, owner, agent])
  return {
    items,
    shown,
    pi,
    owner,
    held,
    info: info?.present ? info : undefined,
    loading: place.kind === "loading" || listed.kind === "loading",
    unavailable:
      place.kind === "unavailable" ||
      place.kind === "failed" ||
      (place.kind === "ready" && !info?.present),
    error: listed.kind === "failed" ? listed.error : undefined,
  }
}
export type Place = ReturnType<typeof usePlace>

const addable: Partial<
  Record<CategoryId, { label: string; kind?: ListKind; name?: string }>
> = {
  models: { label: "Add provider", kind: ModelProvider },
  machines: { label: "Add machine", kind: Machine },
  instructions: { label: "Add instructions", kind: InstructionsKind },
  mcp: {
    label: "Add server",
    kind: { kind: "thing", name: "pi.mcp.server" as KindName } as ListKind,
  },
  content: { label: "New" },
  other: { label: "New" },
}

/** The button beside a page's title, where the reader may add something. */
export function AddItem({
  workspace,
  place,
  category,
}: {
  workspace: WorkspaceId
  place: Place
  category: CategoryId
}) {
  const [adding, setAdding] = useState(false)
  const links = useLinks()
  const add = addable[category]
  const makes = place.held?.data.makes
  if (!add || !place.held?.can.make || !makes?.length) return null
  // An interface is offered where any kind is. The host's sheet narrows it.
  if (add.kind && "kind" in add.kind && add.kind.kind === "thing")
    if (!mayMake(makes, add.kind)) return null
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        data-smith-settings-add={category}
        className="pointer-coarse:h-10"
        onClick={() => setAdding(true)}
      >
        <PlusIcon />
        {add.label}
      </Button>
      {adding && (
        <AddThing
          workspace={workspace}
          {...(add.kind ? { kind: add.kind } : {})}
          onClose={() => setAdding(false)}
          onAdded={(added) => {
            setAdding(false)
            links.open(
              added.kind === "thing"
                ? { kind: "thing", workspace, thing: added.thing }
                : added,
              { kind: "settings" }
            )
          }}
        />
      )}
    </>
  )
}

export function CategoryPage({
  workspace,
  category,
  place,
}: {
  workspace: WorkspaceId
  category: CategoryId
  place: Place
}) {
  const items = place.items?.filter((item) => item.category === category)
  switch (category) {
    case "general":
      return <General workspace={workspace} place={place} />
    case "browser":
      return <BrowserRows />
    case "machines":
      return (
        <MachinesSettings
          workspace={workspace}
          global={place.pi && place.owner}
        />
      )
    case "access":
      return (
        <>
          <Share workspace={workspace} />
          {place.pi && place.owner && (
            <>
              <RowHeading>Everyone on this server</RowHeading>
              <PlaceParts workspace={workspace} part="people" />
            </>
          )}
        </>
      )
    case "plugins":
      return <Plugins />
  }
  if (place.error) return <ErrorLine text={place.error} />
  if (!items) return <Waiting />
  // A page about a few things is their settings, not a list of them.
  const inline = category === "defaults" || category === "backup"
  if (inline && items.length && items.length < 4)
    return items
      .toSorted(
        (a, b) => sections.indexOf(a.row.kind) - sections.indexOf(b.row.kind)
      )
      .map(({ row, kind }) => (
        <section key={row.thing} data-smith-settings-inline="">
          {items.length > 1 && <RowHeading>{kind}</RowHeading>}
          <ItemPage workspace={workspace} thing={row.thing} />
        </section>
      ))
  return (
    <>
      <Items
        workspace={workspace}
        category={category}
        items={items}
        global={place.pi}
      />
      {category === "models" && place.pi && place.owner && (
        <UsageSettings workspace={workspace} />
      )}
    </>
  )
}

export function Waiting() {
  return (
    <div className="flex flex-col gap-2" role="status" aria-label="Loading">
      {[0, 1, 2].map((n) => (
        <span
          key={n}
          className="h-11 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"
        />
      ))}
    </div>
  )
}

export function ItemPage({
  workspace,
  thing,
}: {
  workspace: WorkspaceId
  thing: ThingId
}) {
  return (
    <ThingSettingsPane
      key={thing}
      workspace={workspace}
      thing={thing}
      manage={["opensWith", "move", "delete"]}
    />
  )
}

const notes: Record<string, string> = {
  "pi.prompt.agents-files": "Which AGENTS.md files agents read",
  "pi.prompt.skills": "Where agents look for skills",
  "pi.prompt.templates": "Saved prompts offered in the composer",
  "pi.mcp.files": "Servers from your machine and project files",
  "pi.secrets.settings": "Which vault new secrets go to",
  "pi.public-address.address": "The name other devices open Smith at",
  "pi.radius.account": "Private links, remote access and sync",
}
const empty: Partial<Record<CategoryId, string>> = {
  models: "No model provider yet. Add one so agents can run.",
}

function Items({
  workspace,
  category,
  items,
  global,
}: {
  workspace: WorkspaceId
  category: CategoryId
  items: readonly Item[]
  global: boolean
}) {
  const icon = useKindIcon()
  const links = useLinks()
  const names = useNames()
  const located = useLocate({ kind: "workspace", workspace })
  const from = (row: ManagedRow) => {
    if (row.from === null) return
    const step =
      located.kind === "ready"
        ? located.path.find((each) => each.workspace === row.from)
        : undefined
    return step ? names.place(step.kind, step.name) : "above"
  }
  if (!items.length)
    return <RowNote>{empty[category] ?? "Nothing here yet."}</RowNote>
  return (
    <RowList data={{ "data-smith-settings-items": category }}>
      {items.map(({ row, name, kind, idle }) => {
        const source = from(row)
        const note = notes[row.kind] ?? (kind === name ? undefined : kind)
        return (
          <ChoiceRow
            key={row.thing}
            Icon={icon(row.kind)}
            name={name}
            {...(note ? { description: note } : {})}
            href={links.href(
              { kind: "thing", workspace, thing: row.thing },
              { kind: "settings" }
            )}
            data={{ "data-smith-settings-item": row.thing }}
            end={
              <>
                {row.hidden ? (
                  <Badge variant="outline">Off here</Badge>
                ) : idle ? (
                  <Badge variant="outline">Not in effect</Badge>
                ) : source ? (
                  <span className="truncate">From {source}</span>
                ) : (
                  !global && <Badge>Set here</Badge>
                )}
                <RowChevron />
              </>
            }
          />
        )
      })}
    </RowList>
  )
}
const RowChevron = (): ReactNode => (
  <ChevronRightIcon aria-hidden="true" className="rtl:rotate-180" />
)

// From lib/settings-patch.mjs. `children` are the host's own lines.
type Inherited = {
  from: WorkspaceId
  hidden: boolean
  kind: string
  onHide: ((hidden: boolean) => void) | undefined
  onOverride: (() => void) | undefined
  place: string
  thing: ThingId
  children: ReactNode
}
export const InheritedToken =
  plugin("alivault.smith").component<Inherited>("inherited")
/** Where an item from above is set, and what can be done about it here. */
export function InheritedLines({
  from,
  hidden,
  kind,
  onHide,
  onOverride,
  place,
  thing,
}: Inherited) {
  const links = useLinks()
  const text = useMessageText()
  const page = useRegistry(ThingPages)?.get(kind as KindName)?.value
  const home = useLocate({ kind: "thing", workspace: from, thing })
  // Without these there is no "off", only what the server does by itself.
  const offers = onHide && (hidden || !sections.includes(kind))
  const without = page?.hiddenLine && text(page.hiddenLine)
  return (
    <RowList data={{ "data-smith-inherited": "" }}>
      <ValueRow
        label={hidden ? `From ${place}, off here` : `From ${place}`}
        description={
          hidden
            ? (without ?? "Agents here do not get it.")
            : onOverride
              ? "Follows any change made there."
              : "Set there for everything below it."
        }
        value=""
        control={
          <>
            {home.kind === "ready" && (
              <Button
                size="sm"
                variant="ghost"
                nativeButton={false}
                className="no-underline pointer-coarse:h-10"
                render={
                  <a
                    href={links.href(
                      { kind: "thing", workspace: from, thing },
                      { kind: "settings" }
                    )}
                    data-things-where-it-lives=""
                  />
                }
              >
                Open there
              </Button>
            )}
            {onOverride && (
              <Button
                size="sm"
                variant="outline"
                className="pointer-coarse:h-10"
                data-things-override=""
                onClick={onOverride}
              >
                Change here
              </Button>
            )}
          </>
        }
      />
      {offers && (
        <SwitchRow
          label="Use it here"
          checked={!hidden}
          onChange={(on) => onHide(!on)}
          data={{ "data-things-hide": thing }}
        />
      )}
    </RowList>
  )
}

function General({
  workspace,
  place,
}: {
  workspace: WorkspaceId
  place: Place
}) {
  const names = useNames()
  const located = useLocate({ kind: "workspace", workspace })
  const parent = located.kind === "ready" ? located.path.at(-2) : undefined
  const { info, held } = place
  const rename = held?.can.rename
  const action = useAction(rename)
  const [draft, setDraft] = useState<string>()
  if (!info) return <Waiting />
  const name = names.place(info.kind, info.name)
  const save = async () => {
    const next = draft?.trim()
    if (!rename || action.pending || !next || next === info.name)
      return setDraft(undefined)
    const result = await action.run((ctx) =>
      rename.setName({ name: next }, ctx)
    )
    if (result.kind === "done") setDraft(undefined)
  }
  const changed = draft !== undefined && draft.trim() !== info.name
  return (
    <>
      {!place.pi && (
        <RowList>
          {rename ? (
            <InputRow
              label="Name"
              value={draft ?? info.name}
              onChange={setDraft}
              onSubmit={() => void save()}
              data={{ "data-smith-settings-name": "" }}
              end={
                changed && (
                  <Button
                    size="sm"
                    disabled={action.pending || !draft.trim()}
                    onClick={() => void save()}
                    className="pointer-coarse:h-10"
                  >
                    Save
                  </Button>
                )
              }
            />
          ) : (
            <ValueRow label="Name" value={name} />
          )}
          {parent && (
            <ValueRow
              label={
                info.kind === SessionWorkspace.name && parent.kind !== Pi.name
                  ? "Project"
                  : "Location"
              }
              value={names.place(parent.kind, parent.name)}
            />
          )}
          {info.kind === SessionWorkspace.name && (
            <ValueRow
              label="Works in"
              control={<SessionLocation session={sessionOf(workspace)} />}
            />
          )}
        </RowList>
      )}
      <ErrorLine {...(action.error ? { text: action.error } : {})} />
      <PlaceParts workspace={workspace} part="general" />
    </>
  )
}

function Plugins() {
  const rows = useRegistry(PiSettings) ?? []
  return (
    <RowList>
      {rows.map(({ part, component: Row }) => (
        <Row key={part} />
      ))}
    </RowList>
  )
}
