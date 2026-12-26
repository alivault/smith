import { checkValue, lastName } from "@earendil-works/pi-roam/v1"
import {
  Menu,
  plugin,
  type RouteShape,
  usePageSlot,
} from "@earendil-works/pi-roam/v1/web"
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions"
import {
  sidePart,
  type SidePartProps,
  useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript"
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
} from "react"
import { Button } from "../ui/button.tsx"
import { FileIcon } from "../ui/file-icon.tsx"
import {
  CheckIcon,
  ChevronRightIcon,
  Columns2Icon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FileDiffIcon,
  GitBranchIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  Undo2Icon,
} from "../ui/icons.ts"
import { footer, Frame } from "../ui/frame.tsx"
import { Input } from "../ui/input.tsx"
import { ErrorLine } from "../ui/rows.tsx"
import { ToolButton } from "../ui/toolbar.tsx"
import { TitleTooltip, TooltipProvider } from "../ui/tooltip.tsx"
import type { Repo } from "./bar.tsx"
import {
  type Act,
  type Commit,
  type CommitFile,
  type Detail,
  messages,
  objectId,
} from "./contract.ts"
import styles from "./history.module.css"
import { type Repository, useRead, useRepository } from "./read.ts"
import { splitDiffs } from "./shown.ts"
import { branchName } from "./status.ts"

type Shown = { id: string; path?: string }
const web = plugin("alivault.smith")
const CommitPane = web.sidePart<Shown | undefined>("commit")
// Roam's own drawing of a diff, from lib/conversation-patch.mjs.
const Diff = plugin("pi.vcs").component<{
  text: string
  path: string
  layout: "unified" | "split"
}>("smith-diff")

const route: RouteShape<Shown | undefined> = {
  parse([id, ...names]) {
    if (id === undefined) return { value: undefined, inner: [] }
    if (checkValue(objectId, id) !== undefined) return undefined
    return {
      value: { id, ...(names.length ? { path: names.join("/") } : {}) },
      inner: [],
    }
  },
  format: (shown) =>
    shown ? [shown.id, ...(shown.path ? shown.path.split("/") : [])] : [],
}

/** A tab for a commit, or for one of its files. */
export const commitPart = sidePart<Shown | undefined>({
  token: CommitPane,
  title: messages.message("commit"),
  icon: FileDiffIcon,
  component: CommitView,
  route,
  opens: "open",
  tabs: "each",
  tabTitle: (shown) =>
    shown && (shown.path ? lastName(shown.path) : `Diff ${short(shown.id)}`),
})

export const short = (id: string) => id.slice(0, 7)
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`
const whole = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  })
const letters = {
  added: "A",
  changed: "M",
  deleted: "D",
  renamed: "R",
} as const
const tones = {
  added: "text-emerald-500",
  changed: "text-amber-500",
  deleted: "text-red-500",
  renamed: "text-sky-500",
} as const

export function Counts({ added, removed }: { added: number; removed: number }) {
  if (!added && !removed) return null
  return (
    <span className="inline-flex shrink-0 gap-2 whitespace-nowrap tabular-nums">
      {added > 0 && <span className="text-emerald-500">+{added}</span>}
      {removed > 0 && <span className="text-red-500">−{removed}</span>}
    </span>
  )
}

export function Letter({ kind }: { kind: CommitFile["kind"] }) {
  return (
    <span
      className={`w-[1ch] shrink-0 text-center ${styles.mono} ${tones[kind]}`}
      aria-label={kind}
      title={kind[0]!.toUpperCase() + kind.slice(1)}
    >
      {letters[kind]}
    </span>
  )
}

export function Path({ file }: { file: Pick<CommitFile, "path" | "from"> }) {
  const name = lastName(file.path)
  const folder = file.path.slice(0, -name.length)
  return (
    <span
      className="flex min-w-0 flex-1"
      title={file.from ? `${file.from} → ${file.path}` : file.path}
    >
      {file.from && (
        <span className="min-w-0 shrink-[2] truncate text-muted-foreground">
          {lastName(file.from)} →&nbsp;
        </span>
      )}
      {/* The name stays when the folder has no room. */}
      <span className="min-w-0 shrink-[99] truncate text-muted-foreground">
        {folder}
      </span>
      <span className="max-w-full shrink-0 truncate">{name}</span>
    </span>
  )
}

export function Copy({
  text,
  label,
  children,
}: {
  text: string
  label: string
  children?: string
}) {
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => setDone(false), 1200)
    return () => clearTimeout(timer)
  }, [done])
  return (
    <TitleTooltip title={done ? "Copied" : label} side="bottom">
      <Button
        variant="ghost"
        size={children ? "xs" : "icon-xs"}
        className={`text-muted-foreground ${children ? "pointer-coarse:h-9" : "pointer-coarse:size-9"}`}
        aria-label={label}
        onClick={() =>
          void navigator.clipboard?.writeText(text).then(
            () => setDone(true),
            () => undefined
          )
        }
      >
        {done ? <CheckIcon className="text-emerald-500" /> : <CopyIcon />}
        {children}
      </Button>
    </TitleTooltip>
  )
}

const message = ({ subject, body }: Detail) =>
  body ? `${subject}\n\n${body}` : subject

export function Waiting({ children }: { children: ReactNode }) {
  return (
    <p className={styles.waiting}>
      <LoaderCircleIcon className="size-3.5 motion-safe:animate-spin" />
      {children}
    </p>
  )
}
function Failed({ error, again }: { error: string; again: () => void }) {
  return (
    <p className={styles.waiting} role="alert">
      {error}
      <Button variant="outline" size="xs" onClick={again}>
        Try again
      </Button>
    </p>
  )
}

type Ask = { kind: "branch" | "revert" | "undo"; commit: Commit }
const Acts = createContext<{ ask: (ask: Ask) => void; web?: string }>({
  ask: () => {},
})
/** What can be done with a commit, for the menus of the rows inside. */
export function CommitActs({
  repo,
  web,
  children,
}: {
  repo: Repo
  web?: string
  children: ReactNode
}) {
  const [asked, ask] = useState<Ask>()
  const close = () => ask(undefined)
  return (
    <Acts value={{ ask, ...(web ? { web } : {}) }}>
      {children}
      {asked?.kind === "branch" && (
        <NewBranch repo={repo} commit={asked.commit} onClose={close} />
      )}
      {asked && asked.kind !== "branch" && (
        <Confirm
          repo={repo}
          commit={asked.commit}
          kind={asked.kind}
          onClose={close}
        />
      )}
    </Acts>
  )
}

/** The items of a commit's menu, for a right click and for its ⋯. */
export function CommitItems({
  commit,
  newest,
}: {
  commit: Commit
  /** Where the checkout is. */
  newest: boolean
}) {
  const { ask, web } = use(Acts)
  const side = useSessionSide()
  const copy = (text: string) =>
    void navigator.clipboard?.writeText(text).catch(() => undefined)
  return (
    <>
      <Menu.Item
        icon={<FileDiffIcon />}
        onClick={() => side?.open(CommitPane, { id: commit.id })}
      >
        View diff
      </Menu.Item>
      {web && !commit.local && (
        <Menu.Item
          icon={<ExternalLinkIcon />}
          onClick={() =>
            window.open(`${web}/commit/${commit.id}`, "_blank", "noopener")
          }
        >
          Open on GitHub
        </Menu.Item>
      )}
      <Menu.Separator />
      <Menu.Item icon={<CopyIcon />} onClick={() => copy(commit.id)}>
        Copy hash
      </Menu.Item>
      <Menu.Item icon={<CopyIcon />} onClick={() => copy(commit.subject)}>
        Copy title
      </Menu.Item>
      <Menu.Separator />
      <Menu.Item
        icon={<GitBranchIcon />}
        onClick={() => ask({ kind: "branch", commit })}
      >
        New branch from here…
      </Menu.Item>
      <Menu.Item
        icon={<RotateCcwIcon />}
        onClick={() => ask({ kind: "revert", commit })}
      >
        Revert…
      </Menu.Item>
      {newest && commit.local && commit.parents.length > 0 && (
        <Menu.Item
          icon={<Undo2Icon />}
          onClick={() => ask({ kind: "undo", commit })}
        >
          Undo commit…
        </Menu.Item>
      )}
    </>
  )
}

type Asked = { repo: Repo; commit: Commit; onClose: () => void }
function Question({
  repo,
  title,
  text,
  label,
  act,
  onClose,
  children,
}: Omit<Asked, "commit"> & {
  title: string
  text: ReactNode
  label: string
  /** None while what is asked for is not complete. */
  act: Act | undefined
  children?: ReactNode
}) {
  const [error, setError] = useState<string>()
  const busy = repo.running !== undefined
  return (
    <Frame title={title} onClose={onClose} busy={busy}>
      {(close) => (
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (!act || busy) return
            const why = await repo.act(act, true)
            if (why) setError(why)
            else close()
          }}
        >
          <div className="flex flex-col gap-3 px-4">
            <p className="m-0 leading-5 [overflow-wrap:anywhere] text-muted-foreground">
              {text}
            </p>
            {children}
            <ErrorLine {...(error ? { text: error } : {})} />
          </div>
          <footer className={footer}>
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:h-10"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="pointer-coarse:h-10"
              autoFocus={!children}
              disabled={!act || busy}
            >
              {busy && (
                <LoaderCircleIcon className="motion-safe:animate-spin" />
              )}
              {label}
            </Button>
          </footer>
        </form>
      )}
    </Frame>
  )
}

const title = ({ subject, id }: Commit) => subject || short(id)

function NewBranch({ commit, ...rest }: Asked) {
  const [name, setName] = useState("")
  const branch = name.trim()
  return (
    <Question
      {...rest}
      title="New branch"
      text={<>It starts at “{title(commit)}”, and you switch to it.</>}
      label="Create branch"
      act={
        branchName(branch)
          ? { kind: "create", branch, from: commit.id }
          : undefined
      }
    >
      <Input
        autoFocus
        aria-label="Name of the branch"
        placeholder="Name"
        value={name}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(event) => setName(event.currentTarget.value)}
      />
    </Question>
  )
}

function Confirm({
  commit,
  kind,
  ...rest
}: Asked & { kind: "revert" | "undo" }) {
  const { id } = commit
  return kind === "revert" ? (
    <Question
      {...rest}
      title="Revert commit?"
      text={<>A new commit takes back what “{title(commit)}” changed.</>}
      label="Revert"
      act={{ kind, id }}
    />
  ) : (
    <Question
      {...rest}
      title="Undo commit?"
      text={
        <>
          “{title(commit)}” is removed from the branch. Its changes stay in your
          files, not committed.
        </>
      }
      label="Undo"
      act={{ kind, id }}
    />
  )
}

const first = 12
/** What a commit in the list opens to. */
export function CommitDetail({
  api,
  at,
  commit,
  newest,
}: Repository & { commit: Commit; newest: boolean }) {
  const { id } = commit
  const { data, error, refresh } = useRead((ctx) => api.show({ at, id }, ctx))
  const [all, setAll] = useState(false)
  const side = useSessionSide()
  if (error) return <Failed error={error} again={refresh} />
  if (!data) return <Waiting>Loading commit…</Waiting>
  const files = all ? data.files : data.files.slice(0, first)
  return (
    <TooltipProvider delay={350}>
      <div className={styles.detail}>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="outline"
            size="xs"
            className="me-1 pointer-coarse:h-9"
            disabled={!data.files.length}
            onClick={() => side?.open(CommitPane, { id })}
          >
            <FileDiffIcon />
            View diff
          </Button>
          <Copy text={id} label="Copy full commit hash">
            Hash
          </Copy>
          <Copy text={message(data)} label="Copy commit message">
            Message
          </Copy>
          <Menu.Root>
            <Menu.Trigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="text-muted-foreground pointer-coarse:size-9"
                  aria-label="More actions"
                />
              }
            >
              <EllipsisIcon />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner align="end" sideOffset={4}>
                <Menu.Popup data-smith-ui="" className="min-w-48">
                  <CommitItems commit={commit} newest={newest} />
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </div>
        <p className={styles.meta}>
          {data.author} · {whole(data.at)} ·{" "}
          <span className={styles.mono}>{short(id)}</span>
        </p>
        {data.body && <p className={styles.body}>{data.body}</p>}
        {data.files.length ? (
          <>
            <Totals data={data} />
            <div className={styles.files}>
              {files.map((file) => (
                <button
                  type="button"
                  key={file.path}
                  onClick={() =>
                    side?.open(
                      CommitPane,
                      { id, path: file.path },
                      { pending: true }
                    )
                  }
                >
                  <Letter kind={file.kind} />
                  <FileIcon name={lastName(file.path)} />
                  <Path file={file} />
                  <Counts {...file} />
                </button>
              ))}
              {data.files.length > files.length && (
                <button type="button" onClick={() => setAll(true)}>
                  <span className="text-muted-foreground">
                    Show {data.files.length - files.length} more
                  </span>
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="text-muted-foreground">No file changes.</p>
        )}
      </div>
    </TooltipProvider>
  )
}

function Totals({ data }: { data: Detail }) {
  const { files, cut } = data
  return (
    <div className="flex items-center gap-3 text-xs">
      <span className="text-muted-foreground">
        {cut ? "First " : ""}
        {plural(files.length, "changed file")}
      </span>
      <Counts
        added={files.reduce((sum, file) => sum + file.added, 0)}
        removed={files.reduce((sum, file) => sum + file.removed, 0)}
      />
    </div>
  )
}

function CommitView({
  session,
  conversation,
  route,
}: SidePartProps<Shown | undefined>) {
  const found = useRepository(session, conversation)
  const shown = route.value
  if (!shown) return <p className={styles.note}>No commit chosen.</p>
  if ("note" in found) return <p className={styles.note}>{found.note}</p>
  return (
    <Opened
      key={`${found.key} ${shown.id}`}
      api={found.api}
      at={found.at}
      shown={shown}
    />
  )
}

function Opened({ api, at, shown }: Repository & { shown: Shown }) {
  const { id, path } = shown
  const { data, error, refresh } = useRead((ctx) => api.show({ at, id }, ctx))
  const [beside, setBeside] = usePageSlot(splitDiffs)
  if (error) return <Failed error={error} again={refresh} />
  if (!data) return <Waiting>Loading commit…</Waiting>
  const files = path
    ? data.files.filter((file) => file.path === path)
    : data.files
  return (
    <TooltipProvider delay={350}>
      <div data-smith-ui="" className={styles.pane}>
        <header className={styles.head}>
          <div className="min-w-0 flex-1">
            <h2>{data.subject || "(no subject)"}</h2>
            <div className={styles.meta}>
              <span>{data.author}</span> ·{" "}
              <span title={whole(data.at)}>
                <TimeAgo at={data.at} />
              </span>{" "}
              · <span className={styles.mono}>{short(id)}</span>
              <Copy text={id} label="Copy full commit hash" />
            </div>
          </div>
          <ToolButton
            label={beside ? "Show in one column" : "Show side by side"}
            aria-pressed={beside}
            onClick={() => setBeside(!beside)}
          >
            <Columns2Icon />
          </ToolButton>
        </header>
        <div className={styles.list} data-smith-commit-files="">
          {!path && (
            <div className={styles.story}>
              {data.body && <p className={styles.body}>{data.body}</p>}
              <Totals data={data} />
            </div>
          )}
          {files.map((file) => (
            <FileDiff
              key={file.path}
              api={api}
              at={at}
              id={id}
              file={file}
              layout={beside ? "split" : "unified"}
            />
          ))}
          {!files.length && (
            <p className={styles.note}>
              {path
                ? "This file is not in the part of the commit that was read."
                : "No file changes."}
            </p>
          )}
        </div>
      </div>
    </TooltipProvider>
  )
}

type FileProps = Repository & {
  id: string
  file: CommitFile
  layout: "unified" | "split"
}
const large = 1500
function FileDiff(props: FileProps) {
  const { file } = props
  const [open, setOpen] = useState(file.added + file.removed <= large)
  const [near, setNear] = useState(false)
  const place = useRef<HTMLElement>(null)
  useEffect(() => {
    if (near || !place.current) return
    const watch = new IntersectionObserver(
      (seen) => {
        if (seen.some((each) => each.isIntersecting)) setNear(true)
      },
      { rootMargin: "600px 0px" }
    )
    watch.observe(place.current)
    return () => watch.disconnect()
  }, [near])
  return (
    <section ref={place} className={styles.file} data-smith-commit-file="">
      <button
        type="button"
        className={styles.fileHead}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
        <Letter kind={file.kind} />
        <FileIcon name={lastName(file.path)} />
        <Path file={file} />
        <Counts {...file} />
      </button>
      {open && (
        <div className={styles.diff}>
          {file.binary ? (
            <p className={styles.waiting}>Binary file.</p>
          ) : near ? (
            <Patch {...props} />
          ) : (
            <Waiting>Loading diff…</Waiting>
          )}
        </div>
      )}
    </section>
  )
}

function Patch({ api, at, id, file, layout }: FileProps) {
  const { path, from } = file
  const { data, error, refresh } = useRead((ctx) =>
    api.patch({ at, id, path, ...(from ? { from } : {}) }, ctx)
  )
  if (error) return <Failed error={error} again={refresh} />
  if (!data) return <Waiting>Loading diff…</Waiting>
  return (
    <>
      {file.added || file.removed ? (
        <Diff text={data.text} path={path} layout={layout} />
      ) : (
        <p className={styles.waiting}>No changed lines.</p>
      )}
      {data.cut && (
        <p className={styles.waiting}>
          Large diff. Only the beginning is shown.
        </p>
      )}
    </>
  )
}
