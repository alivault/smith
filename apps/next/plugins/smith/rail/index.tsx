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
import { Messages } from "./messages.tsx"
import { Sidebar } from "@earendil-works/elanor-react"
import {
  bool,
  type FacetSelf,
  PI_WORKSPACE,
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
import { openPlaceSettings } from "../settings/open.ts"
import { rowComponents } from "../ui/host.ts"
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding"
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import {
  AddThing,
  Menu,
  Components,
  componentOf,
  createPortal,
  useCommandKeys,
  homePath,
  plugin,
  useLinkHref,
  useMessageText,
  usePageSlot,
  useWorkspace,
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
import { OpenMenu } from "@earendil-works/pi-roam/v1/web/commands"
import { Button } from "../ui/button.tsx"
import { TitleTooltip, TooltipProvider } from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderPlusIcon,
  InboxIcon,
  ListFilterIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
  XIcon,
} from "../ui/icons.ts"
import { StatusGlyph, statusMarks } from "./status.tsx"
import { SmithMark } from "./mark.tsx"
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
const Filters = createContext({ query: "", status: new Set<Status>() })

function statusOf(row: RailRow) {
  return row.kind === "workspace" && row.presence.kind === "present"
    ? markOf(row.presence)
    : "idle"
}

function matches(
  row: RailRow,
  { query, status }: React.ContextType<typeof Filters>
) {
  return (
    (!status.size || status.has(statusOf(row))) &&
    row.name.toLocaleLowerCase().includes(query)
  )
}

function SmithRail({ model }: { model: RailModel }) {
  const href = useLinkHref()
  const { root, sections } = model
  const text = useMessageText()
  const { input, key } = useRailShortcuts()
  const menuKey = useCommandKeys(OpenMenu)
  const [folded, fold] = usePageSlot(collapsed, root)
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState(new Set<Status>())
  const query = search.trim().toLocaleLowerCase()
  const filters = useMemo(() => ({ query, status }), [query, status])
  const filtering = !!query || status.size > 0
  const order = useOrder()
  const machines = useMachineGroups(model, order.ranks)
  const { groups, headers, projects, readers } = machines
  const [moving, setMoving] = useState<AgentMove>()
  const reorder = useReorder(machines, order, filtering, setMoving)
  const positions = useMemo(
    () => new Map([...projects].map((id, i) => [id, i + 1])),
    [projects]
  )

  // Keep Roam's own sections and RailRowView. Its menus alone have access to the
  // reader's Pin/Unpin call; the tree also knows which pins are already visible.
  // Change only order, visibility and row adornments, never a row's path or ID.
  const tree = useMemo(
    (): RailModel => ({
      ...model,
      state: {
        ...model.state,
        useOpening(workspace) {
          const open = model.state.useOpening(workspace)
          return filtering && projects.has(workspace) && open === "folded"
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
        const sessions = filtering
          ? level.sessions.filter((row) => matches(row, filters))
          : level.sessions
        return { ...level, places, sessions }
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
    [model, root, projects, groups, positions, filtering, filters]
  )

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
    // While filtering, every project is open.
    if (!filtering)
      event.currentTarget
        .querySelector<HTMLElement>(`[data-coding-fold="${id}"]`)
        ?.click()
  }

  return (
    <TooltipProvider delay={350}>
      <nav
        onClickCapture={press}
        data-smith-ui=""
        aria-label="Smith"
        className={styles.rail}
        {...reorder.events}
        data-coding-rail={root}
        data-filtering={filtering || undefined}
      >
        <header
          className={cn(
            styles.top,
            "sticky top-0 z-10 shrink-0 bg-sidebar px-2"
          )}
          data-coding-rail-actions=""
          data-searching={!!search || undefined}
        >
          <div className="flex h-12 items-center gap-1">
            <a
              data-smith-home=""
              aria-label="Smith home"
              href={href(homePath([]))}
              className="me-auto flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-[0.9375rem] font-semibold tracking-[-0.01em] text-sidebar-foreground no-underline hover:bg-sidebar-accent/50 focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:h-10"
            >
              <SmithMark className="shrink-0" />
              Smith
            </a>
            <span data-smith-rail-start="" />
          </div>
          <NewAgent model={model} />
          <div className={cn(styles.find, "flex items-center gap-1")}>
            <TitleTooltip
              title="Search agents"
              side="bottom"
              kbd={key}
              openWhen={(trigger) =>
                !search && !trigger.matches(":focus-within")
              }
            >
              <div
                className={cn(
                  styles.search,
                  "relative flex h-9 min-w-0 flex-1 items-center rounded-lg text-muted-foreground"
                )}
              >
                <SearchIcon
                  className="pointer-events-none absolute start-2 size-4"
                  aria-hidden="true"
                />

                <input
                  ref={input}
                  type="search"
                  aria-label="Search agents"
                  placeholder="Search agents…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      if (!search) e.currentTarget.blur()
                      setSearch("")
                    }
                  }}
                />
                {search && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="absolute end-1"
                    aria-label="Clear agent search"
                    onClick={() => {
                      setSearch("")
                      input.current?.focus()
                    }}
                  >
                    <XIcon />
                  </Button>
                )}
              </div>
            </TitleTooltip>
            {sections.map(
              ({ part, slot, component: Section }) =>
                slot === "header" && (
                  <span
                    key={part}
                    data-coding-section={part}
                    style={
                      {
                        "--command-key": JSON.stringify(menuKey ?? "⋯"),
                      } as React.CSSProperties
                    }
                  >
                    <Section model={model} root={root} />
                  </span>
                )
            )}
          </div>
        </header>
        <div data-smith-rail-inbox="" />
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
          <Filters.Provider value={filters}>
            <ProjectContext.Provider
              value={{
                model,
                headers,
                target: reorder.target,
                after: reorder.after,
                into: reorder.into,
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
                      <div className="flex min-h-8 items-center gap-1 ps-2 text-xs font-medium text-sidebar-foreground/70">
                        <button
                          type="button"
                          className={cn(
                            styles.fold,
                            "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md text-start focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                          )}
                          aria-expanded={!folded}
                          onClick={() => fold(!folded)}
                        >
                          Projects
                          {folded ? (
                            <ChevronRightIcon className="size-4" />
                          ) : (
                            <ChevronDownIcon className="size-4" />
                          )}
                        </button>
                        {reorder.toggle}
                        <StatusMenu status={status} onChange={setStatus} />
                        <RootActions model={model} />
                      </div>
                    )}
                    {places && status.size > 0 && (
                      <div
                        className="flex min-w-0 flex-wrap gap-1 py-1 ps-2"
                        role="group"
                        aria-label="Active filters"
                      >
                        {Array.from(status, (key) => (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            key={key}
                            aria-label={`Remove ${labels[key]} filter`}
                            className="rounded-full pointer-coarse:min-h-8"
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
                        (places &&
                          (!!reorder.list || (folded && !filtering))) ||
                        undefined
                      }
                    >
                      <Section root={root} model={tree} />
                    </div>
                  </section>
                )
              })}
            </ProjectContext.Provider>
          </Filters.Provider>
        </SubagentFocus>
        {query && (
          <Messages key={query} query={query} clear={() => setSearch("")} />
        )}
      </nav>
    </TooltipProvider>
  )
}

function StatusMenu({
  status,
  onChange,
}: {
  status: Set<Status>
  onChange: (value: Set<Status>) => void
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className={cn(styles.filter, iconLink)}
        title="Filter agents by status"
        aria-label="Filter agents by status"
        data-filter-active={status.size > 0 || undefined}
      >
        <ListFilterIcon className="size-4" aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={4}>
          <Menu.Popup data-smith-ui="" className="min-w-40">
            <Menu.Item onClick={() => onChange(new Set())}>
              <span className="flex w-full items-center justify-between gap-3">
                All agents
                {!status.size && (
                  <CheckIcon className="size-3.5" aria-hidden="true" />
                )}
              </span>
            </Menu.Item>
            {statuses.map((key) => (
              <Menu.Item
                key={key}
                role="menuitemcheckbox"
                aria-checked={status.has(key)}
                closeOnClick={false}
                onClick={() => {
                  const next = new Set(status)
                  if (!next.delete(key)) next.add(key)
                  onChange(next)
                }}
              >
                <span className="flex w-full items-center justify-between gap-3">
                  {labels[key]}
                  {status.has(key) ? (
                    <CheckIcon className="size-3.5" aria-hidden="true" />
                  ) : null}
                </span>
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
        "mt-1 flex h-9 items-center gap-2 rounded-lg px-2 text-sm font-medium text-muted-foreground no-underline focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:h-10"
      )}
      data-coding-new=""
      href={href(homePath(["~new", model.root], CodingApp))}
    >
      <SquarePenIcon className="size-4 shrink-0" />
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
} | null>(null)

function ProjectActions({ row }: { row: RailRow }) {
  const { model, headers, target, after, into } = useContext(ProjectContext)!
  const own = model.source.useFacts(row.workspace)
  const href = useLinkHref()
  const machine = headers.get(row.workspace)
  return (
    <span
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
      {own.kind === "ready" &&
        own.value.makes.includes(SessionWorkspace.name) && (
          <TitleTooltip title={`New agent in ${row.name}`} side="right">
            <a
              className={cn(iconLink, "text-sidebar-foreground/70")}
              aria-label={`New agent in ${row.name}`}
              href={href(homePath(["~new", row.workspace], CodingApp))}
            >
              <SquarePenIcon className="size-4" />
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
        className="inline-flex size-4 items-center justify-center"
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
          "h-9 w-full justify-start gap-2 px-[7px] font-medium pointer-coarse:h-10"
      )}
      aria-label={inbox.label}
      data-coding-inbox-entry=""
      aria-current={inbox.pressed ? "page" : undefined}
      aria-pressed={inbox.pressed}
      onClick={inbox.toggle}
    >
      <InboxIcon className="text-muted-foreground" />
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
          <PanelLeftCloseIcon />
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
        {compact ? (
          <PanelLeftOpenIcon className="size-4" />
        ) : (
          <PanelLeftCloseIcon className="size-4" />
        )}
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
  const pi = useWorkspace(PI_WORKSPACE, ["info"])
  const root = pi.kind === "ready" ? pi.held.data.info.workspace : undefined
  const openGlobalSettings = () => {
    if (root) openPlaceSettings({ workspace: root, view: undefined })
  }
  return (
    <TooltipProvider delay={350}>
      <div
        data-smith-ui=""
        className={cn(
          styles.foot,
          "flex shrink-0 items-center gap-1 border-t border-sidebar-border/70 bg-sidebar px-2 pt-2",
          compact && "flex-col px-0"
        )}
        data-coding-rail-foot={frame.kind}
        data-compact={compact || undefined}
      >
        <RailToggle frame={frame} />
        {inbox && <RailInbox frame={frame} inbox={inbox} />}
        {settings && (
          <TitleTooltip title="Settings" side="right" openWhen={() => compact}>
            <Button
              className={cn(
                iconStyle,
                !compact && "flex-1 justify-start gap-2 px-[7px]"
              )}
              size={compact ? "icon" : "default"}
              variant="ghost"
              aria-label="Settings"
              data-coding-pi-settings=""
              aria-haspopup="dialog"
              onClick={openGlobalSettings}
            >
              <SettingsIcon />
              {!compact && "Settings"}
            </Button>
          </TitleTooltip>
        )}
      </div>
    </TooltipProvider>
  )
}
