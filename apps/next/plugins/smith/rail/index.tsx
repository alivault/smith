import { type AgentMove, MoveAgent } from "./move.tsx"
import { useOrder, useReorder } from "./reorder.tsx"
import { noTabMenu, smithBands } from "../appearance/bands.tsx"
import { copyIcon } from "../appearance/copied.tsx"
import { titleDetails } from "../appearance/title-details.tsx"
import { phoneTitle } from "../appearance/phone-title.tsx"
import { queueComponents } from "../queue/index.tsx"
import { composerComponents } from "../composer/index.tsx"
import { answerFoot } from "../appearance/answer.tsx"
import { startOptions } from "../start/index.tsx"
import { SubagentFocus, Subagents } from "./subagents.tsx"
import { Sidebar } from "@earendil-works/elanor-react"
import {
  bool,
  type FacetSelf,
  sessionOf,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { usageComponents } from "../usage/figures.tsx"
import { fileEdit } from "../edit/index.tsx"
import { models } from "../models/index.tsx"
import { fileIcon } from "../ui/file-icon.tsx"
import { changesView } from "../changes/index.tsx"
import { fileHead } from "../changes/file.tsx"
import { settingsComponents } from "../settings/index.tsx"
import { rowComponents } from "../ui/host.ts"
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding"
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import {
  AddThing,
  Menu,
  Components,
  componentOf,
  createPortal,
  homePath,
  plugin,
  useLinkHref,
  useMessageText,
  usePageSlot,
} from "@earendil-works/pi-roam/v1/web"
import {
  RailFootView,
  RailView,
  type RailFootModel,
  type RailModel,
  type RailRow,
} from "@earendil-works/pi-roam/v1/web/coding"
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions"
import {
  createContext,
  type MouseEvent,
  useCallback,
  useContext,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { smith } from "../plugin.ts"
import { registerShortcuts, useRailShortcuts } from "./shortcuts.ts"
import { Button } from "../ui/button.tsx"
import { TitleTooltip, TooltipProvider } from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderInputIcon,
  FolderPlusIcon,
  InboxIcon,
  ListFilterIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "../ui/icons.ts"
import { StatusGlyph, statusMarks } from "./status.tsx"
import { ConnectionStatus, PluginStatus } from "./foot-status.tsx"
import { ProfileMenu } from "./profile-menu.tsx"
import { SmithMark } from "./mark.tsx"
import { Archived } from "./archived.tsx"
import { ShowMore, step, useShown } from "./show-more.tsx"
import { MachineHead, useMachineGroups } from "./machines.tsx"
import styles from "./rail.module.css"
import { TimeTip } from "./time-tip.tsx"

export function registerRail(self: FacetSelf) {
  self.contribute(Components, [
    ...settingsComponents,
    ...usageComponents,
    changesView,
    fileHead,
    fileEdit,
    fileIcon,
    models,
    ...statusMarks,
    ...rowComponents,
    startOptions,
    smithBands,
    noTabMenu,
    answerFoot,
    ...composerComponents,
    ...queueComponents,
    phoneTitle,
    titleDetails,
    copyIcon,
    componentOf(RailView, SmithRail, { replaces: true }),
    componentOf(RailFootView, SmithFoot, { replaces: true }),
  ])
  return registerShortcuts(self)
}

const iconStyle =
  "hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground aria-pressed:bg-sidebar-accent aria-pressed:text-sidebar-accent-foreground"
const iconLink = cn(
  "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground no-underline focus-visible:ring-2 focus-visible:ring-sidebar-ring",
  iconStyle
)
const collapsed = plugin(smith.name).pageSlot<boolean>("projects-collapsed", {
  initial: false,
  stored: { version: 1, schema: bool() },
})
const statuses = ["working", "unread", "failed", "idle"] as const
type Status = (typeof statuses)[number]
const labels = {
  working: "Working",
  unread: "Unread",
  failed: "Failed",
  idle: "Idle",
}
const Filters = createContext(new Set<Status>())
/** Which agents: a status is only of those that are not archived. */
const scopes = { all: "All", active: "Active", archived: "Archived" } as const
type Scope = keyof typeof scopes

function statusOf(row: RailRow) {
  return row.kind === "workspace" && row.presence.kind === "present"
    ? markOf(row.presence)
    : "idle"
}

const matches = (row: RailRow, status: Set<Status>) =>
  !status.size || status.has(statusOf(row))

const MoveIcon = () => <FolderInputIcon className="size-4" aria-hidden="true" />
/** Roam's menus of the rows, with a folder for Move. */
const menusOf = (menus: RailModel["menus"]): RailModel["menus"] => ({
  ...menus,
  menu(row, levels) {
    const menu = menus.menu(row, levels)
    if (menu.kind !== "ready") return menu
    return {
      ...menu,
      items: menu.items.map((item) =>
        item.icon === "move" ? { ...item, icon: MoveIcon } : item
      ),
    }
  },
})

function SmithRail({ model }: { model: RailModel }) {
  const href = useLinkHref()
  const { root, sections } = model
  const text = useMessageText()
  const rail = useRailShortcuts()
  const [folded, fold] = usePageSlot(collapsed, root)
  const [status, setStatus] = useState(new Set<Status>())
  const [scope, setScope] = useState<Scope>("active")
  const filtering = status.size > 0
  // Only projects that have what was asked for, all of them open.
  const unfolded = filtering || scope === "archived"
  const order = useOrder()
  const machines = useMachineGroups(model, order.ranks)
  const { groups, headers, projects, readers } = machines
  const [moving, setMoving] = useState<AgentMove>()
  const [shown, show] = useShown(root)
  const reorder = useReorder(machines, order, unfolded, setMoving)
  const positions = useMemo(
    () => new Map([...projects].map((id, i) => [id, i + 1])),
    [projects]
  )

  // Keep Roam's own sections and RailRowView. Its menus alone have access to the
  // reader's Pin/Unpin call; the tree also knows which pins are already visible.
  // Change only order, visibility and row adornments, never a row's path or ID.
  // One object while the host's stays, so that no row is drawn again for it.
  const menus = useMemo(() => menusOf(model.menus), [model.menus])
  const tree = useMemo(
    (): RailModel => ({
      ...model,
      menus,
      state: {
        ...model.state,
        useOpening(workspace) {
          const open = model.state.useOpening(workspace)
          return unfolded && projects.has(workspace) && open === "folded"
            ? "person"
            : open
        },
      },
      level(held) {
        const level = model.level(held)
        let places = level.places
        if (level.workspace === root && positions.size) {
          // Leave non-project rows in their original slots.
          const sorted = places
            .filter((row) => positions.has(row.workspace))
            .sort(
              (a, b) =>
                (groups.get(a.workspace) ?? 0) -
                  (groups.get(b.workspace) ?? 0) ||
                positions.get(a.workspace)! - positions.get(b.workspace)!
            )
          let at = 0
          places = places.map((row) =>
            positions.has(row.workspace) ? sorted[at++]! : row
          )
        }
        const sessions =
          scope === "archived"
            ? []
            : filtering
              ? level.sessions.filter((row) => matches(row, status))
              : level.sessions
        const project = level.workspace
        if (!projects.has(project)) return { ...level, places, sessions }
        // Its latest agents, and those at work further down.
        const count = shown[project] ?? step
        const latest = sessions.filter(
          (row, i) => i < count || statusOf(row) === "working"
        )
        return {
          ...level,
          places,
          sessions: latest,
          ...(sessions.length > step && {
            smithMore: (
              <ShowMore
                count={count}
                total={sessions.length}
                hidden={sessions.length - latest.length}
                onShow={(next) => show(project, next)}
              />
            ),
          }),
        }
      },
      look(row) {
        const look = model.look(row)
        if (row.kind !== "workspace") return look
        if (
          row.workspaceKind === Project.name &&
          row.presence.kind === "present"
        ) {
          return {
            ...look,
            line: ProjectActions,
            icon: { kind: "kind", component: FolderIcon },
          }
        }
        if (row.workspaceKind === SessionWorkspace.name)
          return { ...look, mark: AgentStatus }
        return look
      },
    }),
    [
      model,
      menus,
      root,
      projects,
      groups,
      positions,
      filtering,
      unfolded,
      scope,
      status,
      shown,
      show,
    ]
  )

  function choose(next: Scope) {
    setScope(next)
    if (next !== "active") setStatus(new Set())
  }
  function filter(next: Set<Status>) {
    setStatus(next)
    if (next.size) setScope("active")
  }
  // Projects that are folded hide nothing that was asked for.
  const shut = folded && !filtering && scope === "active"

  // A project's name opens and closes it, as its icon does. With a key held it
  // is still a link, for a new tab.
  function press(event: MouseEvent) {
    const link = (event.target as Element).closest<HTMLElement>(
      "a[data-coding-row]"
    )
    const id = link?.dataset.codingRow
    if (!id || !projects.has(id as WorkspaceId)) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    event.stopPropagation()
    if (!unfolded)
      event.currentTarget
        .querySelector<HTMLElement>(`[data-coding-fold="${id}"]`)
        ?.click()
  }

  return (
    <TooltipProvider>
      <nav
        ref={rail}
        onClickCapture={press}
        data-smith-ui=""
        aria-label="Smith"
        className={styles.rail}
        {...reorder.events}
        data-coding-rail={root}
        data-filtering={filtering || undefined}
        data-scope={scope}
      >
        <header
          className={cn(
            styles.top,
            "sticky top-0 z-10 shrink-0 border-b border-sidebar-border bg-sidebar px-2 pb-2"
          )}
          data-coding-rail-actions=""
        >
          <div className="flex h-12 items-center gap-1">
            {/* First, where it is in the compact rail: it stays under the
                pointer. */}
            <span data-smith-rail-start="" />
            <a
              data-smith-home=""
              aria-label="Smith home"
              href={href(homePath([]))}
              className="me-auto flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-[0.9375rem] font-semibold tracking-[-0.01em] text-sidebar-foreground no-underline hover:bg-sidebar-accent/50 focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:h-10"
            >
              <SmithMark className="shrink-0" />
              Smith
            </a>
          </div>
          <NewAgent model={model} />
          {/* Roam's own button, over the row: it closes the drawer first and
                knows where the focus was. */}
          <div
            className={cn(
              styles.search,
              "relative flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-sm font-normal text-sidebar-foreground pointer-coarse:h-10"
            )}
          >
            <SearchIcon className="size-4 shrink-0" aria-hidden="true" />
            <span aria-hidden="true">Search</span>
            {sections.map(
              ({ part, slot, component: Section }) =>
                slot === "header" && (
                  <span key={part} data-coding-section={part}>
                    <Section model={model} root={root} />
                  </span>
                )
            )}
          </div>
          <div data-smith-rail-inbox="" />
        </header>
        <TimeTip />
        {readers}
        {moving && (
          <MoveAgent
            key={`${moving.agent} ${moving.to}`}
            {...moving}
            onDone={() => setMoving(undefined)}
          />
        )}
        <SubagentFocus>
          <Filters.Provider value={status}>
            <ProjectContext.Provider
              value={{
                model,
                headers,
                target: reorder.target,
                after: reorder.after,
                into: reorder.into,
                archived: scope === "active" ? undefined : scope,
              }}
            >
              {sections.map((section) => {
                if (section.slot !== "body") return null
                const { part, title, component: Section } = section
                const places = part === "pi.coding.places"
                return (
                  <section key={part} data-coding-section={part}>
                    {title && <h3>{text(title)}</h3>}
                    {places && (
                      <div
                        className={cn(
                          styles.head,
                          "flex min-h-8 items-center gap-1 ps-2 text-xs font-normal text-sidebar-foreground/70"
                        )}
                      >
                        <button
                          type="button"
                          className={cn(
                            styles.fold,
                            "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md text-start focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                          )}
                          aria-expanded={!shut}
                          onClick={() => {
                            if (folded && !shut) choose("active")
                            else fold(!folded)
                          }}
                        >
                          Projects
                          {shut ? (
                            <ChevronRightIcon className="size-4" />
                          ) : (
                            <ChevronDownIcon className="size-4" />
                          )}
                        </button>
                        {reorder.toggle}
                        <FilterMenu
                          scope={scope}
                          status={status}
                          onScope={choose}
                          onStatus={filter}
                        />
                        <RootActions model={model} />
                      </div>
                    )}
                    {places && (filtering || scope !== "active") && (
                      <div
                        className="flex min-w-0 flex-wrap gap-1 py-1 ps-2"
                        role="group"
                        aria-label="Active filters"
                      >
                        {scope !== "active" && (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            aria-label={`Remove ${scopes[scope]} filter`}
                            className="rounded-full font-normal pointer-coarse:min-h-8"
                            onClick={() => choose("active")}
                          >
                            {scopes[scope]} <XIcon aria-hidden="true" />
                          </Button>
                        )}
                        {Array.from(status, (key) => (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            key={key}
                            aria-label={`Remove ${labels[key]} filter`}
                            className="rounded-full font-normal pointer-coarse:min-h-8"
                            onClick={() =>
                              setStatus((previous) => {
                                const next = new Set(previous)
                                next.delete(key)
                                return next
                              })
                            }
                          >
                            {labels[key]} <XIcon aria-hidden="true" />
                          </Button>
                        ))}
                      </div>
                    )}
                    {places && reorder.error && (
                      <p role="alert">{reorder.error}</p>
                    )}
                    {places && reorder.list}
                    <div
                      className={styles.section}
                      data-folded={
                        (places && (!!reorder.list || shut)) || undefined
                      }
                    >
                      <Section root={root} model={tree} />
                    </div>
                    {places && scope !== "active" && (
                      <Archived place={root} whole={scope === "archived"} />
                    )}
                  </section>
                )
              })}
            </ProjectContext.Provider>
          </Filters.Provider>
        </SubagentFocus>
      </nav>
    </TooltipProvider>
  )
}

function FilterMenu({
  scope,
  status,
  onScope,
  onStatus,
}: {
  scope: Scope
  status: Set<Status>
  onScope: (value: Scope) => void
  onStatus: (value: Set<Status>) => void
}) {
  const check = (on: boolean) =>
    on && <CheckIcon className="size-3.5" aria-hidden="true" />
  return (
    <Menu.Root>
      <Menu.Trigger
        className={cn(styles.filter, iconLink)}
        title="Filter agents"
        aria-label="Filter agents"
        data-filter-active={status.size > 0 || scope !== "active" || undefined}
      >
        <ListFilterIcon className="size-4" aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={4}>
          <Menu.Popup data-smith-ui="" className="min-w-40">
            {(Object.keys(scopes) as Scope[]).map((key) => (
              <Menu.Item
                key={key}
                role="menuitemradio"
                aria-checked={scope === key}
                endAdornment={check(scope === key)}
                onClick={() => onScope(key)}
              >
                {scopes[key]}
              </Menu.Item>
            ))}
            <Menu.Separator />
            {statuses.map((key) => (
              <Menu.Item
                key={key}
                role="menuitemcheckbox"
                aria-checked={status.has(key)}
                closeOnClick={false}
                endAdornment={check(status.has(key))}
                onClick={() => {
                  const next = new Set(status)
                  if (!next.delete(key)) next.add(key)
                  onStatus(next)
                }}
              >
                {labels[key]}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** A row above the search. The compact rail has Roam's own button for it. */
function NewAgent({ model }: { model: RailModel }) {
  const href = useLinkHref()
  const root = model.source.useFacts(model.root)
  if (
    root.kind !== "ready" ||
    !root.value.makes.includes(SessionWorkspace.name)
  )
    return null
  return (
    <a
      className={cn(
        iconStyle,
        "mt-1 flex h-9 items-center gap-2 rounded-lg px-2 text-sm font-normal text-sidebar-foreground no-underline focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:h-10"
      )}
      data-coding-new=""
      href={href(homePath(["~new", model.root], CodingApp))}
    >
      <PlusIcon className="size-4 shrink-0" />
      New agent
    </a>
  )
}

function RootActions({ model }: { model: RailModel }) {
  const [adding, setAdding] = useState(false)
  const root = model.source.useFacts(model.root)
  if (root.kind !== "ready" || !model.offersAny(root.value)) return null
  const { makes } = root.value
  const project = makes.includes(Project.name)
  return (
    <>
      {project && (
        <TitleTooltip title="Add project" side="bottom">
          <Button
            size="icon"
            variant="ghost"
            className={iconStyle}
            aria-label="Add project"
            onClick={() => setAdding(true)}
          >
            <FolderPlusIcon />
          </Button>
        </TitleTooltip>
      )}
      {!project && (
        <TitleTooltip title="Add thing">
          <Button
            size="icon"
            variant="ghost"
            className={iconStyle}
            aria-label="Add thing"
            onClick={() => setAdding(true)}
          >
            <PlusIcon />
          </Button>
        </TitleTooltip>
      )}
      {adding && (
        <AddThing
          workspace={model.root}
          start={project ? { kind: Project.name } : undefined}
          opens
          onClose={() => setAdding(false)}
          onAdded={() => setAdding(false)}
        />
      )}
    </>
  )
}

const ProjectContext = createContext<{
  model: RailModel
  target: ReturnType<typeof useReorder>["target"]
  into: ReturnType<typeof useReorder>["into"]
  after: boolean
  headers: ReturnType<typeof useMachineGroups>["headers"]
  /** Each project lists what is archived in it: too, or only that. */
  archived: "all" | "archived" | undefined
} | null>(null)

function ProjectActions({ row }: { row: RailRow }) {
  const { model, headers, target, after, into, archived } =
    useContext(ProjectContext)!
  const opening = model.state.useOpening(row.workspace)
  const open = archived === "archived" || opening !== "folded"
  // Below its agents, in the project's own item.
  const [item, setItem] = useState<Element | null>(null)
  const attach = useCallback((at: HTMLElement | null) => {
    setItem(at?.closest('[data-coding-item-of="place"]') ?? null)
  }, [])
  const own = model.source.useFacts(row.workspace)
  const href = useLinkHref()
  const machine = headers.get(row.workspace)
  return (
    <span
      ref={attach}
      className={styles.actions}
      data-drop={
        into === row.workspace
          ? "into"
          : target === row.workspace
            ? after
              ? "after"
              : "before"
            : undefined
      }
    >
      {machine && <MachineHead machine={machine} />}
      {item &&
        archived &&
        open &&
        createPortal(
          <Archived place={row.workspace} root={model.root} />,
          item
        )}
      {own.kind === "ready" &&
        own.value.makes.includes(SessionWorkspace.name) && (
          <TitleTooltip title={`New agent in ${row.name}`} side="right">
            <a
              className={cn(iconLink, "text-sidebar-foreground/70")}
              aria-label={`New agent in ${row.name}`}
              href={href(homePath(["~new", row.workspace], CodingApp))}
            >
              <PlusIcon className="size-4" />
            </a>
          </TitleTooltip>
        )}
    </span>
  )
}

function AgentStatus({ row }: { row: RailRow }) {
  const filters = useContext(Filters)
  // Pinned is a separate paged selection (it doesn't pass through model.level).
  const status = statusOf(row)
  const visible = matches(row, filters)
  // The mark is inside a native row's menu cell. Portal into that row's
  // item, so child links are siblings of the row, not nested controls.
  // Keep the original row, its selection, keyboard bindings and Pin menu.
  const [host, setHost] = useState<Element | null>(null)
  const attach = useCallback((dot: HTMLElement | null) => {
    setHost(
      dot?.closest(
        '[data-coding-item-of="session"], [data-coding-pinned-item]'
      ) ?? null
    )
  }, [])
  return (
    <>
      <span
        className="inline-flex size-4 items-center justify-center text-primary"
        ref={attach}
        data-state={status}
        aria-label={labels[status]}
        role="img"
        title={labels[status]}
        data-filtered={!visible || undefined}
      >
        <StatusGlyph status={status} />
      </span>
      {host &&
        visible &&
        row.kind === "workspace" &&
        row.presence.kind === "present" && (
          <Subagents
            host={host}
            session={sessionOf(row.workspace)}
            name={row.name}
          />
        )}
    </>
  )
}

// RailFootView owns the live frame even on mobile. Keep its native trigger,
// including the stored collapse preference, and project it into the first
// header slot. Roam retains the expanded tree while rendering compact tools.
/** A place above for a control whose data only the foot has. */
function useRailSlot(selector: string, frame: string) {
  const anchor = useRef<HTMLSpanElement>(null)
  const [slot, setSlot] = useState<Element | null>(null)
  useLayoutEffect(() => {
    setSlot(
      anchor.current
        ?.closest("[data-coding-sidebar],[data-coding-drawer-kept]")
        ?.querySelector(selector) ?? null
    )
  }, [selector, frame])
  return [anchor, slot] as const
}

/** Inbox under the search, in both forms of the rail. */
function RailInbox({
  frame,
  inbox,
}: {
  frame: RailFootModel["frame"]
  inbox: NonNullable<RailFootModel["inbox"]>
}) {
  const compact = frame.kind === "sidebar" && frame.collapsed
  const [anchor, slot] = useRailSlot(
    compact ? "[data-coding-compact-top]" : "[data-smith-rail-inbox]",
    compact ? "compact" : frame.kind
  )
  const button = (
    <Button
      variant="ghost"
      size={compact ? "icon" : "default"}
      className={cn(
        iconStyle,
        "relative",
        !compact &&
          "h-9 w-full justify-start gap-2 px-[7px] font-normal text-sidebar-foreground pointer-coarse:h-10"
      )}
      aria-label={inbox.label}
      data-coding-inbox-entry=""
      aria-current={inbox.pressed ? "page" : undefined}
      aria-pressed={inbox.pressed}
      onClick={inbox.toggle}
    >
      <InboxIcon />
      {!compact && <span className="truncate">{inbox.tip}</span>}
      {inbox.waiting && (
        <i
          className={
            compact
              ? "absolute start-5 top-1 size-1.5 rounded-full bg-primary"
              : "ms-auto me-1 size-2 rounded-full bg-primary"
          }
          data-state="unread"
          data-coding-inbox-badge=""
        />
      )}
    </Button>
  )
  return (
    <>
      <span hidden ref={anchor} />
      {slot &&
        createPortal(
          compact ? (
            <TitleTooltip title={inbox.label} side="right">
              {button}
            </TitleTooltip>
          ) : (
            button
          ),
          slot
        )}
    </>
  )
}

function RailToggle({ frame }: { frame: RailFootModel["frame"] }) {
  const anchor = useRef<HTMLSpanElement>(null)
  const compact = frame.kind === "sidebar" && frame.collapsed
  const [slot, setSlot] = useState<Element | null>(null)
  const ref = useRef<HTMLButtonElement>(null)
  const restore = useRef(false)
  useLayoutEffect(() => {
    const rail = anchor.current?.closest(
      "[data-coding-sidebar],[data-coding-drawer-kept]"
    )
    setSlot(
      rail?.querySelector(
        compact ? "[data-coding-compact-top]" : "[data-smith-rail-start]"
      ) ?? null
    )
  }, [compact, frame.kind])
  useLayoutEffect(() => {
    if (restore.current && ref.current?.isConnected) {
      restore.current = false
      ref.current.focus({ preventScroll: true })
    }
  }, [slot])
  const label =
    frame.kind === "drawer"
      ? "Close sidebar"
      : compact
        ? "Expand sidebar"
        : "Collapse sidebar"
  const trigger =
    frame.kind === "drawer" ? (
      <TitleTooltip
        title={label}
        side="bottom"
        openWhen={(trigger) =>
          trigger.matches(":hover") && !trigger.matches(":focus-visible")
        }
      >
        <Button
          size="icon"
          variant="ghost"
          aria-label={label}
          onClick={frame.close}
        >
          <PanelLeftIcon />
        </Button>
      </TitleTooltip>
    ) : (
      // It has a tooltip of its own, from its label.
      <Sidebar.Trigger
        ref={ref}
        data-smith-ui=""
        className={cn(styles.collapse, iconLink)}
        aria-pressed={undefined}
        aria-expanded={!compact}
        aria-label={label}
        data-coding-rail-collapse=""
        onClick={(e) => {
          restore.current = e.detail === 0
        }}
      >
        <PanelLeftIcon className="size-4" />
      </Sidebar.Trigger>
    )
  return (
    <>
      <span hidden ref={anchor} />
      {slot ? createPortal(trigger, slot) : trigger}
    </>
  )
}

function SmithFoot({ model }: { model: RailFootModel }) {
  const { frame, inbox, settings } = model
  const compact = frame.kind === "sidebar" && frame.collapsed
  // The top bar leaves out what is here (appearance/panes.css). A page without
  // a sidebar keeps it.
  useLayoutEffect(() => {
    const page = document.documentElement
    page.setAttribute("data-smith-footed", "")
    return () => page.removeAttribute("data-smith-footed")
  }, [])
  return (
    <TooltipProvider>
      <div
        data-smith-ui=""
        className={cn(
          styles.foot,
          "flex shrink-0 flex-col gap-1 border-t border-sidebar-border/70 bg-sidebar px-2 pt-2",
          compact && "items-center px-0"
        )}
        data-coding-rail-foot={frame.kind}
        data-compact={compact || undefined}
      >
        {frame.kind === "sidebar" && <PluginStatus compact={compact} />}
        <div className={cn("flex items-center gap-1", compact && "flex-col")}>
          <RailToggle frame={frame} />
          {inbox && <RailInbox frame={frame} inbox={inbox} />}
          {frame.kind === "sidebar" && compact && <ConnectionStatus compact />}
          <ProfileMenu
            compact={compact}
            settings={!!settings}
            status={
              frame.kind === "sidebar" && <ConnectionStatus compact={false} />
            }
          />
        </div>
      </div>
    </TooltipProvider>
  )
}
