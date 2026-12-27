import {
  type FacetSelf,
  PI_WORKSPACE,
  type ThingId,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import {
  type Command,
  command,
  componentOf,
  homePath,
  pageHold,
  plugin,
  redirect,
  Settings,
  useCommand,
  useLinkHref,
  useLinks,
  useLocate,
  useMe,
  useMessageText,
  useNames,
  useNarrowViewport,
  usePageView,
  useRegistry,
  useWorkspace,
  type ViewHost,
  ViewHostProvider,
  type ViewRoute,
} from "@earendil-works/pi-roam/v1/web"
import {
  MeModalRoute,
  type MeRoute,
  type MeSection,
} from "@earendil-works/pi-roam/v1/web/chrome"
import {
  type ModalRouteProps,
  openModalRoute,
  pageOf,
  useModalRouteHref,
} from "@earendil-works/pi-roam/v1/web/kit"
import { PreferenceSections } from "@earendil-works/pi-roam/v1/web/preferences"
import {
  Component,
  type ComponentType,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { NotificationSettings } from "../notifications/settings.tsx"
import { smith } from "../plugin.ts"
import { Button } from "../ui/button.tsx"
import { Surface, SurfaceClose, SurfaceTitle } from "../ui/dialog.tsx"
import {
  ArchiveRestoreIcon,
  ArrowLeftIcon,
  BellIcon,
  BlocksIcon,
  BookOpenTextIcon,
  BotIcon,
  ChevronRightIcon,
  CpuIcon,
  FilesIcon,
  GlobeIcon,
  KeyboardIcon,
  KeyRoundIcon,
  LaptopIcon,
  LogOutIcon,
  NetworkIcon,
  PaletteIcon,
  PlugIcon,
  SearchIcon,
  ServerIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  UserIcon,
  UsersIcon,
  WrenchIcon,
} from "../ui/icons.ts"
import { Input } from "../ui/input.tsx"
import { ErrorLine } from "../ui/rows.tsx"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select.tsx"
import { cn } from "../ui/utils.ts"
import {
  formatPlace,
  PLACE,
  parsePlace,
  type PlacePage,
  settingsLink,
} from "./address.ts"
import {
  type Category,
  type CategoryId,
  categories,
  matchesSearch,
} from "./categories.ts"
import { NOTIFICATIONS, openPlaceSettings } from "./open.ts"
import {
  AddItem,
  CategoryPage,
  InheritedLines,
  InheritedToken,
  ItemPage,
  type Place,
  usePlace,
  Waiting,
} from "./place.tsx"
import "./settings.css"

// One Settings dialog for the person, Global, a project and an agent. It keeps
// the host's personal settings address, so every existing link still works, and
// draws the host's own pages for the items inside it.
type OwnSection = Exclude<MeSection["kind"], "section">
const chrome = plugin("pi.chrome")
const Frame = chrome.component<ModalRouteProps<MeRoute>>("smith-settings")
const Body = chrome.component<{
  section: OwnSection
  route: ViewRoute<MeRoute>
  heading: RefObject<HTMLHeadingElement | null>
}>("smith-settings-body")
export const SignOut = chrome.component<{
  children: (action: {
    run: () => void
    pending: boolean
    error: string | undefined
  }) => ReactNode
}>("smith-sign-out")

const icons: Record<CategoryId, ComponentType> = {
  general: SettingsIcon,
  models: CpuIcon,
  defaults: SlidersHorizontalIcon,
  instructions: BookOpenTextIcon,
  tools: WrenchIcon,
  mcp: PlugIcon,
  browser: GlobeIcon,
  machines: ServerIcon,
  network: NetworkIcon,
  secrets: KeyRoundIcon,
  backup: ArchiveRestoreIcon,
  other: BlocksIcon,
  content: FilesIcon,
  access: UsersIcon,
  plugins: BlocksIcon,
}

type Personal = {
  key: string
  title: string
  words: string
  Icon: ComponentType
  piece: string[]
}
function usePersonal(): Personal[] {
  const sections = useRegistry(PreferenceSections)
  const text = useMessageText()
  return useMemo(
    () => [
      {
        key: "profile",
        title: "Profile",
        words: "name role account groups",
        Icon: UserIcon,
        piece: ["profile"],
      },
      {
        key: "preferences",
        title: "Preferences",
        words: "theme appearance dark light language transcript detail",
        Icon: PaletteIcon,
        piece: ["preferences"],
      },
      {
        key: NOTIFICATIONS,
        title: "Notifications",
        words: "push ntfy phone alerts silence",
        Icon: BellIcon,
        piece: [NOTIFICATIONS],
      },
      ...(sections ?? []).map((entry) => ({
        key: entry.name,
        title: text(entry.title),
        words: entry.name === "keys" ? "keys hotkeys bindings" : "",
        Icon: entry.name === "keys" ? KeyboardIcon : entry.icon,
        piece: [entry.name],
      })),
      {
        key: "sign-ins",
        title: "Devices",
        words: "sign in sign out browser qr phone security session",
        Icon: LaptopIcon,
        piece: ["sign-ins"],
      },
    ],
    [sections, text]
  )
}

// The history entry this document was loaded on. A dialog open on it was opened
// by an earlier document, or by its address, and closes in place: going back to
// that document's entry does nothing in WebKit, which left the dialog stuck.
type Entry = { currentEntry?: { key: string } | null }
const entryKey = () =>
  (window as { navigation?: Entry }).navigation?.currentEntry?.key
const loadedOn = entryKey()
function closeOver(close: () => void) {
  if (!loadedOn || entryKey() !== loadedOn) return close()
  const page = pageOf(location.pathname + location.search)
  history.replaceState(history.state, "", page)
}

function SettingsDialog(props: ModalRouteProps<MeRoute>) {
  const { route } = props
  const close = useCallback(() => closeOver(props.close), [props.close])
  const { value, inner } = route
  const narrow = useNarrowViewport()
  const page = usePageView()
  const pi = useWorkspace(PI_WORKSPACE, ["info"])
  const info = pi.kind === "ready" ? pi.held.data.info : undefined
  const root = info?.present ? info.workspace : undefined
  const asked =
    value.kind === "section" && value.name === PLACE
      ? parsePlace(inner)
      : undefined
  // The place on screen decides what else can be configured from here. A link
  // to a place elsewhere shows that place's own path instead.
  const path = page.kind === "app" || page.kind === "target" ? page.path : []
  const here = path.filter((row) => row.present).map((row) => row.workspace)
  const outside = asked && !here.includes(asked.workspace)
  const elsewhere = useLocate(
    outside ? { kind: "workspace", workspace: asked.workspace } : undefined
  )
  const rows = outside
    ? elsewhere.kind === "ready"
      ? elsewhere.path
      : []
    : path
  const scopes = rows.filter((row) => row.present)
  const [chosen, choose] = useState<WorkspaceId>()
  const workspace = asked?.workspace ?? chosen ?? root ?? scopes[0]?.workspace
  if (asked && asked.workspace !== chosen) choose(asked.workspace)

  const links = useLinks()
  const replace = route.replace
  const go = useCallback(
    (next: PlacePage) =>
      replace({ kind: "section", name: PLACE }, formatPlace(next)),
    [replace]
  )
  // Settings links inside a page stay in this dialog. Everything else leaves it.
  const host = useMemo<ViewHost>(
    () => ({
      open(target, to) {
        if (to?.kind === "settings" && target.kind === "thing")
          return go({
            workspace: target.workspace,
            view: { thing: target.thing },
          })
        if (to?.kind === "settings" && target.kind === "workspace")
          return go({ workspace: target.workspace, view: undefined })
        links.open(target, to)
      },
    }),
    [go, links]
  )
  const shared = {
    route,
    close,
    narrow,
    asked,
    scopes: scopes.length ? scopes : undefined,
    onScope: (next: WorkspaceId) =>
      go({
        workspace: next,
        view: asked?.view && "category" in asked.view ? asked.view : undefined,
      }),
  }
  return (
    <ViewHostProvider value={host}>
      <Surface
        onClose={close}
        phone="full"
        data={{ "data-smith-settings": "", "data-me": "smith" }}
        className="h-[min(50rem,88dvh)] max-h-none max-w-[min(60rem,calc(100vw-2rem))] overflow-hidden"
      >
        {workspace ? (
          <WithPlace key={workspace} workspace={workspace} {...shared} />
        ) : (
          <Layout {...shared} place={undefined} workspace={undefined} />
        )}
      </Surface>
    </ViewHostProvider>
  )
}
type Scope = { workspace: WorkspaceId; kind: string; name: string }
type Shared = {
  route: ViewRoute<MeRoute>
  close: () => void
  narrow: boolean
  asked: PlacePage | undefined
  scopes: readonly Scope[] | undefined
  onScope: (workspace: WorkspaceId) => void
}
function WithPlace(props: Shared & { workspace: WorkspaceId }) {
  const place = usePlace(props.workspace)
  return <Layout {...props} place={place} />
}

function Layout({
  route,
  close,
  narrow,
  asked,
  scopes,
  onScope,
  workspace,
  place,
}: Shared & {
  workspace: WorkspaceId | undefined
  place: Place | undefined
}) {
  const personal = usePersonal()
  const { value } = route
  const view = asked?.view
  const thing = view && "thing" in view ? view.thing : undefined
  const item = place?.items?.find((each) => each.row.thing === thing)
  const first = place?.shown.find(({ id }) => id !== "general")?.id
  const category: CategoryId | undefined = !asked
    ? undefined
    : view && "category" in view
      ? view.category
      : thing
        ? item?.category
        : place && !place.pi
          ? "general"
          : first
  const own =
    value.kind === "start"
      ? "profile"
      : value.kind === "section"
        ? value.name
        : value.kind === "another-device"
          ? "sign-ins"
          : value.kind
  // A phone starts at the list of pages; a desktop shows the first one beside it.
  const list = value.kind === "start" || (asked && !view)
  const nav = (
    <Nav
      personal={personal}
      selected={asked ? category : own}
      place={place}
      workspace={workspace}
      scopes={scopes}
      onScope={onScope}
      narrow={narrow}
      close={close}
    />
  )
  if (narrow && list) return nav
  const back = () => route.replace({ kind: "start" })
  const page = (
    <Page
      key={JSON.stringify([value, route.inner[0], category, thing])}
      route={route}
      close={close}
      narrow={narrow}
      personal={personal}
      asked={asked}
      place={place}
      category={category}
      thing={thing}
      onList={
        narrow
          ? () =>
              asked
                ? route.replace({ kind: "section", name: PLACE }, [
                    asked.workspace,
                  ])
                : back()
          : undefined
      }
    />
  )
  if (narrow) return page
  return (
    <div className="flex min-h-0 flex-1">
      {nav}
      {page}
    </div>
  )
}

function Nav({
  personal,
  selected,
  place,
  workspace,
  scopes,
  onScope,
  narrow,
  close,
}: {
  personal: Personal[]
  selected: string | undefined
  place: Place | undefined
  workspace: WorkspaceId | undefined
  scopes: readonly Scope[] | undefined
  onScope: (workspace: WorkspaceId) => void
  narrow: boolean
  close: () => void
}) {
  const me = useMe()
  const names = useNames()
  const href = useModalRouteHref()
  const [query, setQuery] = useState("")
  const at = (piece: readonly string[]) => href(MeModalRoute, piece)
  const search = query.trim()
  const mine = personal.filter(({ title, words }) =>
    matchesSearch(query, title, words)
  )
  const shown = (place?.shown ?? []).filter(({ title, words, description }) =>
    matchesSearch(query, title, words, description)
  )
  const found = search
    ? (place?.items ?? []).filter(({ name, kind }) =>
        matchesSearch(query, name, kind)
      )
    : []
  const nothing = search && !mine.length && !shown.length && !found.length
  const active = useRef<HTMLAnchorElement>(null)
  // Move with the selection, also when a link inside a page changed it.
  useLayoutEffect(() => {
    active.current?.scrollIntoView({ block: "nearest" })
  }, [selected])
  const link = (
    key: string,
    title: string,
    Icon: ComponentType,
    piece: readonly string[]
  ) => {
    const current = !narrow && selected === key
    return (
      <li key={key}>
        <a
          ref={current ? active : undefined}
          data-smith-reset=""
          data-smith-settings-nav={key}
          href={at(piece)}
          aria-current={current ? "page" : undefined}
          className={cn(
            "flex h-8 min-w-0 items-center gap-2.5 rounded-lg px-2 text-sm text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0",
            current && "bg-sidebar-accent font-medium text-foreground",
            narrow && "h-12 gap-3 px-3 text-base text-foreground [&_svg]:size-5"
          )}
        >
          <Icon />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {narrow && (
            <ChevronRightIcon
              aria-hidden="true"
              className="text-muted-foreground"
            />
          )}
        </a>
      </li>
    )
  }
  const heading = (title: string) => (
    <h3 className="m-0 px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">
      {title}
    </h3>
  )
  const section = (id: Category["group"]) => {
    const rows = shown.filter(({ group }) => group === id)
    if (!rows.length || !workspace) return null
    return (
      <section key={id} aria-label={id}>
        {id !== "Agents" && heading(id)}
        <ul data-smith-reset="" className="flex flex-col gap-0.5">
          {rows.map((each) =>
            link(each.id, each.title, icons[each.id], [
              PLACE,
              ...formatPlace({ workspace, view: { category: each.id } }),
            ])
          )}
        </ul>
      </section>
    )
  }
  const scope = scopes?.find((each) => each.workspace === workspace)
  const label = (each: Scope) =>
    names.place(each.kind as Parameters<typeof names.place>[0], each.name)
  return (
    <nav
      aria-label="Settings"
      className={cn(
        "flex min-h-0 flex-col bg-sidebar",
        narrow ? "flex-1" : "w-60 shrink-0 border-r border-border"
      )}
    >
      <header className="flex shrink-0 items-center gap-2 px-4 pt-4 pb-2">
        <SurfaceTitle className="flex-1">Settings</SurfaceTitle>
        {narrow && <SurfaceClose onClick={close} />}
      </header>
      <div className="relative mx-3 mb-2 flex shrink-0 items-center">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute start-2.5 size-3.5 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Search settings"
          placeholder="Search"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !query) return
            event.preventDefault()
            event.stopPropagation()
            setQuery("")
          }}
          className="ps-8 pointer-coarse:h-10"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-transparent px-3 pb-3 [scrollbar-width:thin]">
        {mine.length > 0 && (
          <section aria-label="You">
            {heading("You")}
            <ul data-smith-reset="" className="flex flex-col gap-0.5">
              {mine.map((each) =>
                link(each.key, each.title, each.Icon, each.piece)
              )}
            </ul>
          </section>
        )}
        {place && !place.unavailable && (
          <div
            className={cn(
              scopes && scopes.length > 1 && "mt-4",
              nothing && "hidden"
            )}
          >
            {scopes && scopes.length > 1 ? (
              <Select
                items={scopes.map((each) => ({
                  value: each.workspace,
                  label: label(each),
                }))}
                value={workspace ?? null}
                onValueChange={(next) => next && onScope(next as WorkspaceId)}
              >
                <SelectTrigger
                  aria-label="Settings for"
                  data-smith-settings-scope=""
                  className="mb-1.5 w-full bg-background font-medium"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  {scopes.map((each) => (
                    <SelectItem key={each.workspace} value={each.workspace}>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{label(each)}</span>
                        {names.kind(each.kind) !== label(each) && (
                          <span className="text-xs text-muted-foreground">
                            {names.kind(each.kind)}
                          </span>
                        )}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              !search && heading(scope ? label(scope) : "Global")
            )}
            {(["Agents", "System", "Access"] as const).map(section)}
            {found.length > 0 && (
              <section aria-label="Items">
                {heading("Items")}
                <ul data-smith-reset="" className="flex flex-col gap-0.5">
                  {found.map(({ row, name, category }) =>
                    link(`item:${row.thing}`, name, icons[category], [
                      PLACE,
                      ...formatPlace({
                        workspace: workspace!,
                        view: { thing: row.thing },
                      }),
                    ])
                  )}
                </ul>
              </section>
            )}
          </div>
        )}
        {nothing && (
          <p className="m-0 px-2 py-4 text-sm text-muted-foreground">
            No settings match “{search}”.
          </p>
        )}
      </div>
      <footer className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]">
        <span className="min-w-0 flex-1 truncate px-2 text-[0.8125rem] text-muted-foreground">
          {me?.kind === "person" ? me.name : ""}
        </span>
        <SignOut>
          {({ run, pending, error }) => (
            <>
              <ErrorLine {...(error ? { text: error } : {})} />
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                data-me-sign-out=""
                onClick={run}
                className="pointer-coarse:h-10"
              >
                <LogOutIcon />
                Sign out
              </Button>
            </>
          )}
        </SignOut>
      </footer>
    </nav>
  )
}

function Page({
  route,
  close,
  narrow,
  personal,
  asked,
  place,
  category,
  thing,
  onList,
}: {
  route: ViewRoute<MeRoute>
  close: () => void
  narrow: boolean
  personal: Personal[]
  asked: PlacePage | undefined
  place: Place | undefined
  category: CategoryId | undefined
  thing: ThingId | undefined
  onList: (() => void) | undefined
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const { value } = route
  const about =
    place?.shown.find(({ id }) => id === category) ??
    categories.find(({ id }) => id === category)
  const nested = value.kind === "another-device" || thing !== undefined
  const title = nested
    ? value.kind === "another-device"
      ? "Sign in another device"
      : (about?.title ?? "Settings")
    : asked
      ? (about?.title ?? "Settings")
      : (personal.find(
          ({ key }) =>
            key ===
            (value.kind === "start"
              ? "profile"
              : value.kind === "section"
                ? value.name
                : value.kind)
        )?.title ?? "Settings")
  const up = () =>
    value.kind === "another-device"
      ? route.replace({ kind: "sign-ins" })
      : asked &&
        route.replace(
          { kind: "section", name: PLACE },
          formatPlace({
            workspace: asked.workspace,
            view: category ? { category } : undefined,
          })
        )
  const back = nested ? up : onList
  return (
    <section
      aria-label={title}
      data-smith-settings-page={thing ? "item" : (category ?? value.kind)}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex min-h-14 shrink-0 items-center gap-2 px-4 pt-2 md:px-6">
        {back && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={
              nested && value.kind !== "another-device"
                ? `Back to ${about?.title ?? "settings"}`
                : nested
                  ? "Back to devices"
                  : "All settings"
            }
            data-smith-settings-back=""
            onClick={() => back()}
            className="-ms-1.5 pointer-coarse:size-10"
          >
            <ArrowLeftIcon className="rtl:rotate-180" />
          </Button>
        )}
        {/* The dialog's own name is in the side navigation on a desktop. */}
        {narrow ? (
          <SurfaceTitle className="flex-1 truncate">{title}</SurfaceTitle>
        ) : (
          <h2
            ref={heading}
            tabIndex={-1}
            className="m-0 min-w-0 flex-1 truncate text-base font-medium outline-none"
          >
            {title}
          </h2>
        )}
        {asked && place && category && !thing && (
          <AddItem
            workspace={asked.workspace}
            place={place}
            category={category}
          />
        )}
        <SurfaceClose onClick={close} />
      </header>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] md:px-6">
        <div className="w-full" data-smith-settings-body="">
          {asked && about && !thing && (
            <p className="m-0 pb-4 text-[0.8125rem] leading-5 text-muted-foreground">
              {about.description}
            </p>
          )}
          <PageBoundary>
            <Content
              route={route}
              heading={heading}
              asked={asked}
              place={place}
              category={category}
              thing={thing}
            />
          </PageBoundary>
        </div>
      </div>
    </section>
  )
}

function Content({
  route,
  heading,
  asked,
  place,
  category,
  thing,
}: {
  route: ViewRoute<MeRoute>
  heading: RefObject<HTMLHeadingElement | null>
  asked: PlacePage | undefined
  place: Place | undefined
  category: CategoryId | undefined
  thing: ThingId | undefined
}) {
  const sections = useRegistry(PreferenceSections)
  const { value } = route
  if (asked) {
    if (place?.unavailable) return <Unavailable />
    if (thing) return <ItemPage workspace={asked.workspace} thing={thing} />
    if (!place || !category) return <Waiting />
    return (
      <CategoryPage
        workspace={asked.workspace}
        category={category}
        place={place}
      />
    )
  }
  if (value.kind === "section") {
    if (value.name === NOTIFICATIONS) return <NotificationSettings />
    const entry = sections?.find(({ name }) => name === value.name)
    if (!entry) return sections ? <Unavailable /> : <Waiting />
    const Section = entry.component
    return (
      <Section
        piece={route.inner}
        onPiece={(piece) => route.replace(value, piece)}
      />
    )
  }
  const section = value.kind === "start" ? "profile" : value.kind
  return (
    <>
      {section === "sign-ins" && (
        <Button
          variant="outline"
          className="mb-2 pointer-coarse:h-10"
          onClick={() => route.replace({ kind: "another-device" })}
        >
          <LaptopIcon />
          Sign in another device
        </Button>
      )}
      <Body section={section} route={route} heading={heading} />
    </>
  )
}
const Unavailable = () => (
  <p className="m-0 py-6 text-sm text-muted-foreground">
    These settings are not available to you, or no longer exist.
  </p>
)

/** A plugin's failing page leaves the rest of Settings usable. */
class PageBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="flex flex-col items-start gap-3 py-4">
        <p role="alert" className="m-0 text-sm text-muted-foreground">
          This page stopped working. The other settings are not affected.
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => this.setState({ failed: false })}
        >
          Try again
        </Button>
      </div>
    )
  }
}

// The last screen that was not a settings page: what the dialog opens over when
// something in the host moves to a settings address by itself.
let screen: string | undefined
const isSettings = (href: string) =>
  settingsLink(href, location.origin) !== undefined

/** Follows the host's settings links into the dialog without leaving the page. */
function SettingsLinks() {
  const href = useLinkHref()
  const pi = useWorkspace(PI_WORKSPACE, ["info"])
  const root = pi.kind === "ready" ? pi.held.data.info.workspace : undefined
  const page = usePageView()
  useEffect(() => {
    const at = pageOf(location.pathname + location.search)
    if (page.kind !== "loading" && !isSettings(location.origin + at))
      screen = at
  }, [page])
  useEffect(() => {
    const base = href("/")
    const follow = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return
      const link = event
        .composedPath()
        .find((target) => target instanceof HTMLAnchorElement)
      if (!link || link.target || link.hasAttribute("download")) return
      const to = settingsLink(link.href, location.origin, base)
      const workspace = to?.workspace ?? root
      if (!to || !workspace) return
      event.preventDefault()
      openPlaceSettings({
        workspace,
        view: to.thing ? { thing: to.thing } : undefined,
      })
    }
    // Before the host's own listener on the document, after a menu's handlers.
    window.addEventListener("click", follow, { capture: true })
    return () => window.removeEventListener("click", follow, { capture: true })
  }, [href, root])
  useCommand(openGlobal, () =>
    root
      ? openPlaceSettings({ workspace: root, view: undefined })
      : openModalRoute(MeModalRoute)
  )
  return null
}

/**
 * Stands where the host would draw a settings page, reached by its address or a
 * command. Puts the last screen back and opens the dialog over it, in place.
 */
function SettingsRedirect({
  target,
}: {
  target: { workspace: WorkspaceId } & (
    | { kind: "workspace" }
    | { kind: "thing"; thing: ThingId }
  )
}) {
  const thing = target.kind === "thing" ? target.thing : undefined
  const { workspace } = target
  useLayoutEffect(() => {
    const back = screen ?? homePath([])
    const piece = [
      MeModalRoute,
      PLACE,
      ...formatPlace({ workspace, view: thing ? { thing } : undefined }),
    ]
    redirect(
      `${back}${back.includes("?") ? "&" : "?"}modal=${piece.map(encodeURIComponent).join("/")}`
    )
  }, [workspace, thing])
  return null
}

const labels = smith.messages({ en: { open: "Open settings" } }, "settings")
export const openGlobal: Command = {
  id: smith.id("open-settings"),
  title: labels.message("open"),
  icon: SettingsIcon,
  // The first is the one that menus show.
  keys: [
    "mod+shift+,",
    { key: "ctrl+,", platform: "mac" },
    { key: "alt+,", platform: "other" },
  ],
}
export const settingsComponents = [
  componentOf(Frame, SettingsDialog, { replaces: true }),
  componentOf(Settings, SettingsRedirect, { replaces: true }),
  componentOf(InheritedToken, InheritedLines),
]
export function registerSettings(self: FacetSelf) {
  command(self, openGlobal)
  pageHold(self, SettingsLinks)
  return labels.translations
}
