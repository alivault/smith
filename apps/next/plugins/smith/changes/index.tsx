import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1"
import type { Location } from "@earendil-works/pi-roam/v1/harness"
import {
  type ChangedFile,
  type ChangedFiles,
  type Comment,
  type Stack,
  Vcs,
  type VcsRange,
} from "@earendil-works/pi-roam/v1/vcs"
import {
  componentOf,
  type PlainAccess,
  plugin,
  useAction,
  useHeld,
  useMe,
  usePageSlot,
} from "@earendil-works/pi-roam/v1/web"
import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { gitEvent, GitBar, type Repo, useWorking } from "../history/bar.tsx"
import { Counts } from "../history/commit.tsx"
import { useRead } from "../history/read.ts"
import { splitDiffs } from "../history/shown.ts"
import { Button } from "../ui/button.tsx"
import { footer, Frame } from "../ui/frame.tsx"
import {
  CheckIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  Columns2Icon,
  FolderIcon,
  LoaderCircleIcon,
} from "../ui/icons.ts"
import { ErrorLine } from "../ui/rows.tsx"
import { ToolButton } from "../ui/toolbar.tsx"
import { TooltipProvider } from "../ui/tooltip.tsx"
import styles from "./changes.module.css"
import { Commits, type Picked, pickedOf } from "./commits.tsx"
import { Files } from "./file.tsx"
import { Tree } from "./tree.tsx"

type Review = PlainAccess<typeof Vcs>
type Where = { session: SessionId; location: Location }
// From lib/changes-patch.mjs, which also lends the two below.
const Token = plugin("alivault.smith").component<Where & { turns: number }>(
  "changes"
)
type Place = {
  at: Location
  machine: Location["machine"]
  root: Stack["root"]
  range: VcsRange
  generation: number
}
const roam = plugin("pi.vcs")
const File = roam.component<{
  file: ChangedFile
  stale: boolean
  place: Place
  review: Review
  comments: readonly Comment[] | undefined
  layout: "unified" | "split"
  viewed: boolean
  onViewed: (path: string, viewed: boolean) => void
  opened: boolean
  onOpen: (path: string, open: boolean) => void
}>("smith-file")
const Threads = roam.component<{
  comments: readonly Comment[]
  review: Review
  stale: boolean
}>("smith-threads")

type Scope = "uncommitted" | "branch"
type Found = {
  stack: Stack
  /** What there is to show: the branch only where it left another one. */
  scope: Scope
  branch: boolean
  /** How many commits are picked. None: the whole branch. */
  commits: number
  place: Place | undefined
  changed: ChangedFiles
}
const none: ChangedFiles = { files: [], folders: [], cut: false }

/** The changes in the working copy or on the branch, read as one answer. */
function useChanges(
  review: Review | undefined,
  at: Location,
  chosen: Scope | undefined,
  picked: Picked,
  generation: number
) {
  const [found, setFound] = useState<Found | "none">()
  const [error, setError] = useState<string>()
  const [read, setRead] = useState<string>()
  const action = useAction()
  const key = [chosen, picked?.anchor, picked?.other, generation].join(" ")
  const load = useEffectEvent(async (signal: AbortSignal) => {
    if (!review) return
    const result = await action.overlap(async (ctx) => {
      const answer = await review.stack({ at }, ctx)
      if (answer.kind === "none") return "none" as const
      const { stack } = answer
      const [newest] = stack.revisions
      const working = newest?.kind === "working" ? newest : undefined
      const commits = stack.revisions.length - (working ? 1 : 0)
      const branch = stack.base !== null && commits > 0
      const scope: Scope =
        branch && (chosen ?? (working ? "uncommitted" : "branch")) === "branch"
          ? "branch"
          : "uncommitted"
      const span = pickedOf(stack.revisions, picked)
      const range =
        scope === "branch"
          ? { from: span.at(-1)!.revision, to: span[0]!.revision }
          : working && { from: working.revision, to: working.revision }
      const changed = range ? await review.files({ at, range }, ctx) : none
      return {
        stack,
        scope,
        branch,
        commits:
          scope === "branch" && span !== stack.revisions ? span.length : 0,
        changed,
        place: range && {
          at,
          machine: at.machine,
          root: stack.root,
          range,
          generation,
        },
      }
    })
    if (signal.aborted) return
    if (result.kind === "done") {
      setFound(result.value)
      setError(undefined)
    } else if (result.kind === "failed") setError(result.error)
    setRead(key)
  })
  useEffect(() => {
    if (!review) return
    const request = new AbortController()
    void load(request.signal)
    return () => request.abort()
  }, [review, key])
  return { found, error, stale: read !== key }
}

function Changes({ session, location, turns }: Where & { turns: number }) {
  const repo = useWorking({ session, location })
  const hold = useHeld(Vcs, { session }, ["comments"])
  const [changes, setChanges] = useState(0)
  const generation = turns + changes
  const [chosen, choose] = useState<Scope>()
  const [picked, pick] = useState<Picked>()
  const review = hold.kind === "ready" ? hold.held.plain : undefined
  const { found, error, stale } = useChanges(
    review,
    location,
    chosen,
    picked,
    generation
  )
  useEffect(() => {
    const again = () => setChanges((count) => count + 1)
    window.addEventListener(gitEvent, again)
    return () => window.removeEventListener(gitEvent, again)
  }, [])
  if (hold.kind === "failed" || hold.kind === "unavailable")
    return (
      <Note>
        {hold.kind === "failed" ? hold.error : "Changes are unavailable."}
      </Note>
    )
  if (found === "none")
    return <Note>This folder is not in a Git repository.</Note>
  return (
    <TooltipProvider delay={350}>
      <div data-smith-ui="" data-smith-changes="" className={styles.pane}>
        <GitBar repo={repo} />
        {found && review && hold.kind === "ready" ? (
          <Listing
            key={`${found.stack.root} ${found.scope}`}
            found={found}
            stale={stale}
            error={error}
            repo={repo}
            review={review}
            comments={hold.held.data.comments.rows}
            picked={picked}
            onPicked={pick}
            onScope={choose}
          />
        ) : (
          <div className={styles.scroll}>
            <Note bad={!!error}>{error ?? "Loading changes…"}</Note>
          </div>
        )}
      </div>
    </TooltipProvider>
  )
}

function Note({ children, bad }: { children: ReactNode; bad?: boolean }) {
  return (
    <p className={styles.note} role={bad ? "alert" : undefined}>
      {children}
    </p>
  )
}

const first = 200
/** Diffs longer than this wait for a click, also when all are opened. */
const long = 2000
/** With more files than this, none is open until a person opens it. */
const many = 100
/** From here the files are beside the diffs, else folded above them. */
const wideFrom = 640

/** What a person does to scroll. It ends a jump's hold on its file. */
const scrolls = ["wheel", "touchstart", "pointerdown", "keydown"] as const

function Listing({
  found: { stack, scope, branch, place, changed, commits },
  stale,
  error,
  repo,
  review,
  comments,
  picked,
  onPicked,
  onScope,
}: {
  found: Found
  stale: boolean
  error: string | undefined
  repo: Repo
  review: Review
  comments: readonly Comment[]
  picked: Picked
  onPicked: (picked: Picked) => void
  onScope: (scope: Scope) => void
}) {
  const [split, setSplit] = usePageSlot(splitDiffs)
  // One commit's changes to a file are not those of the whole branch.
  const range = place?.range
  const part = commits ? `${range?.from} ${range?.to}` : ""
  const mark = useCallback((path: string) => `${part}\n${path}`, [part])
  const [viewed, setViewed] = useState<ReadonlySet<string>>(new Set())
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [every, setEvery] = useState<boolean>()
  const [shown, setShown] = useState(first)
  const [discarding, setDiscarding] = useState<string>()
  const [jump, setJump] = useState<{ path: string }>()
  const [unfolded, setUnfolded] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  const { files, folders } = changed
  useLayoutEffect(() => {
    const element = body.current!
    const measure = () => setWide(element.clientWidth >= wideFrom)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // A jump keeps its file at the top while the diffs above it load.
  useEffect(() => {
    const view = scroller.current
    if (!jump || !view) return
    const hold = () => {
      const file = view.querySelector(
        `[data-vcs-file="${CSS.escape(jump.path)}"], [data-smith-folder="${CSS.escape(jump.path)}"]`
      )
      if (file)
        view.scrollTop +=
          file.getBoundingClientRect().top - view.getBoundingClientRect().top
    }
    const observer = new ResizeObserver(hold)
    const release = () => observer.disconnect()
    hold()
    for (const child of view.children) observer.observe(child)
    for (const type of scrolls)
      view.addEventListener(type, release, { passive: true })
    return () => {
      release()
      for (const type of scrolls) view.removeEventListener(type, release)
    }
  }, [jump])
  const onViewed = useCallback(
    (path: string, on: boolean) =>
      setViewed((now) => {
        const next = new Set(now)
        if (on) next.add(mark(path))
        else next.delete(mark(path))
        return next
      }),
    [mark]
  )
  const onOpen = useCallback(
    (path: string, open: boolean) =>
      setOpened((now) => new Map(now).set(path, open)),
    []
  )
  const all = useCallback((open: boolean) => {
    setEvery(open)
    setOpened(new Map())
    if (open) setViewed(new Set())
  }, [])
  function go(path: string) {
    const at = files.findIndex((file) => file.path === path)
    if (at >= shown) setShown(at + 1)
    onOpen(path, true)
    setUnfolded(false)
    setJump({ path })
  }
  const committed = scope === "branch"
  const acts = useMemo(
    () => ({ all, discard: committed ? undefined : setDiscarding }),
    [all, committed]
  )
  const byFile = useMemo(() => {
    const by = new Map<string, Comment[]>()
    for (const comment of comments) {
      if (comment.anchor.root !== stack.root) continue
      const { path } = comment.anchor
      const list = by.get(path)
      if (list) list.push(comment)
      else by.set(path, [comment])
    }
    return by
  }, [comments, stack.root])
  const elsewhere = useMemo(() => {
    const listed = new Set(files.map((file) => file.path))
    return [...byFile]
      .filter(
        ([path]) =>
          !listed.has(path) &&
          !folders.some((folder) => path.startsWith(`${folder.path}/`))
      )
      .flatMap(([, list]) => list)
  }, [byFile, files, folders])
  const isOpen = ({ path, additions, deletions }: ChangedFile) =>
    opened.get(path) ??
    ((every ?? files.length <= many) && additions + deletions <= long)
  const isViewed = (path: string) => viewed.has(mark(path))
  const some = files.some((file) => isOpen(file) && !isViewed(file.path))
  // Those of a new folder with very many files wait for a click each.
  const section = (file: ChangedFile, inside = false) =>
    place && (
      <File
        key={file.path}
        file={file}
        stale={stale}
        place={place}
        review={review}
        comments={byFile.get(file.path)}
        layout={split ? "split" : "unified"}
        viewed={isViewed(file.path)}
        onViewed={onViewed}
        opened={inside ? (opened.get(file.path) ?? false) : isOpen(file)}
        onOpen={onOpen}
      />
    )
  const count =
    files.length + folders.reduce((sum, folder) => sum + folder.files, 0)
  const done = files.filter((file) => isViewed(file.path)).length
  const total = (
    <>
      <span>
        {count} {count === 1 ? "file" : "files"}
      </span>
      <Counts
        added={files.reduce((sum, file) => sum + file.additions, 0)}
        removed={files.reduce((sum, file) => sum + file.deletions, 0)}
      />
      {done > 0 && (
        <span className={styles.done}>
          {done} of {files.length} viewed
        </span>
      )}
    </>
  )
  const navigator = (
    <>
      {committed && <Commits stack={stack} picked={picked} onPick={onPicked} />}
      {wide && count > 0 && <div className={styles.total}>{total}</div>}
      <Tree
        changed={changed}
        picked={jump?.path}
        comments={(path) => byFile.get(path)?.length ?? 0}
        viewed={isViewed}
        onPick={go}
      />
    </>
  )
  const against = !committed
    ? "Since the last commit"
    : !commits
      ? `Compared with ${stack.base!.name}`
      : commits === 1
        ? "One commit"
        : `${commits} commits together`
  return (
    <Files value={acts}>
      <div className={styles.bar}>
        {branch ? (
          <div role="group" aria-label="Changes" className={styles.scopes}>
            {(["uncommitted", "branch"] as const).map((each) => (
              <button
                key={each}
                type="button"
                aria-pressed={each === scope}
                onClick={() => onScope(each)}
              >
                {each === "branch" ? "Branch" : "Uncommitted"}
              </button>
            ))}
          </div>
        ) : (
          <span className={styles.name}>Changes</span>
        )}
        <span className={styles.against} title={against}>
          {against}
        </span>
        {files.length > 0 && (
          <span className="ms-auto flex shrink-0 text-muted-foreground">
            <ToolButton
              label={some ? "Close all files" : "Open all files"}
              onClick={() => all(!some)}
            >
              {some ? <ChevronsDownUpIcon /> : <ChevronsUpDownIcon />}
            </ToolButton>
            <ToolButton
              label={split ? "Show in one column" : "Show side by side"}
              aria-pressed={split}
              onClick={() => setSplit(!split)}
            >
              <Columns2Icon />
            </ToolButton>
          </span>
        )}
      </div>
      <Drafts review={review} comments={comments} />
      <div ref={body} className={styles.body} data-wide={wide || undefined}>
        {(count > 0 || committed) &&
          (wide ? (
            <nav aria-label="Changed files" className={styles.navigator}>
              {navigator}
            </nav>
          ) : (
            <nav aria-label="Changed files" className={styles.folded}>
              <button
                type="button"
                className={styles.unfold}
                aria-expanded={unfolded}
                onClick={() => setUnfolded(!unfolded)}
              >
                <ChevronRightIcon
                  aria-hidden="true"
                  className={styles.chevron}
                />
                {total}
              </button>
              {unfolded && <div className={styles.navigator}>{navigator}</div>}
            </nav>
          ))}
        <div
          // What another pick shows starts at the top.
          key={part}
          ref={scroller}
          className={styles.scroll}
          data-smith-changed-files=""
        >
          {error && <Note bad>{error}</Note>}
          {files.slice(0, shown).map((file) => section(file))}
          {place &&
            folders.map((folder) => (
              <Folder
                key={folder.path}
                folder={folder}
                review={review}
                place={place}
                section={section}
                opened={opened}
                onOpen={onOpen}
              />
            ))}
          {files.length > shown && (
            <button
              type="button"
              className={styles.more}
              onClick={() => setShown(shown + first)}
            >
              Show {Math.min(first, files.length - shown)} more of{" "}
              {files.length}
            </button>
          )}
          {changed.cut && <Note>Only the first files are listed.</Note>}
          {count === 0 && !error && (
            <p className={styles.empty}>
              <CheckIcon aria-hidden="true" className="size-4 text-success" />
              {commits
                ? "No changes in this commit"
                : committed
                  ? "No changes on this branch"
                  : "Nothing to commit"}
            </p>
          )}
          {elsewhere.length > 0 && (
            <section className={styles.elsewhere}>
              <h3>Comments on other files</h3>
              <Threads comments={elsewhere} review={review} stale={stale} />
            </section>
          )}
        </div>
      </div>
      {discarding !== undefined && (
        <Discard
          repo={repo}
          path={discarding}
          onClose={() => setDiscarding(undefined)}
        />
      )}
    </Files>
  )
}

type Within = {
  review: Review
  place: Place
  section: (file: ChangedFile, inside: boolean) => ReactNode
  opened: ReadonlyMap<string, boolean>
  onOpen: (path: string, open: boolean) => void
}
/** A new folder with very many files, listed once it is opened. */
function Folder({
  folder,
  section,
  ...rest
}: Within & { folder: ChangedFiles["folders"][number] }) {
  const { opened, onOpen } = rest
  const open = opened.get(folder.path) ?? false
  return (
    <section data-smith-folder={folder.path}>
      <button
        type="button"
        className={styles.folder}
        aria-expanded={open}
        onClick={() => onOpen(folder.path, !open)}
      >
        <ChevronRightIcon aria-hidden="true" className={styles.chevron} />
        <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{folder.path}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {folder.files} new files
        </span>
      </button>
      {open && <Inside {...rest} path={folder.path} section={section} />}
    </section>
  )
}
function Inside({
  review,
  place,
  path,
  section,
  ...rest
}: Within & { path: string }) {
  const { data, error } = useRead((ctx) =>
    review.files({ at: place.at, range: place.range, folder: path }, ctx)
  )
  if (!data) return <Note bad={!!error}>{error ?? "Loading files…"}</Note>
  return (
    <>
      {data.files.map((file) => (
        <Fragment key={file.path}>{section(file, true)}</Fragment>
      ))}
      {data.folders.map((folder) => (
        <Folder
          key={folder.path}
          folder={folder}
          review={review}
          place={place}
          section={section}
          {...rest}
        />
      ))}
    </>
  )
}

/** Comments that this person wrote and the agent doesn't have yet. */
function Drafts({
  review,
  comments,
}: {
  review: Review
  comments: readonly Comment[]
}) {
  const me = useMe()
  const action = useAction(review)
  const count = comments.filter(
    ({ state, author }) =>
      state === "draft" &&
      author.kind === "person" &&
      me?.kind === "person" &&
      author.person === me.person
  ).length
  if (!count) return null
  return (
    <div className={styles.drafts}>
      <span className="min-w-0 flex-1">
        {action.error ?? `${count} ${count === 1 ? "comment" : "comments"}`}
      </span>
      <Button
        size="sm"
        className="pointer-coarse:h-10"
        disabled={action.pending}
        onClick={() =>
          void action.run((ctx) => review.send({ requestId: uuidv7() }, ctx))
        }
      >
        Send to agent
      </Button>
    </div>
  )
}

function Discard({
  repo,
  path,
  onClose,
}: {
  repo: Repo
  path: string
  onClose: () => void
}) {
  const [error, setError] = useState<string>()
  const busy = repo.running !== undefined
  return (
    <Frame title="Discard changes?" onClose={onClose} busy={busy}>
      {(close) => (
        <>
          <div className="flex flex-col gap-3 px-4">
            <p className="m-0 leading-5 [overflow-wrap:anywhere] text-muted-foreground">
              {path} goes back to the last commit. A new file is deleted. This
              can't be undone.
            </p>
            <ErrorLine {...(error ? { text: error } : {})} />
          </div>
          <footer className={footer}>
            <Button
              variant="outline"
              className="pointer-coarse:h-10"
              autoFocus
              disabled={busy}
              onClick={close}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              className="pointer-coarse:h-10"
              disabled={busy}
              onClick={async () => {
                const why = await repo.act(
                  { kind: "discard", path, confirmed: true },
                  true
                )
                if (why) setError(why)
                else close()
              }}
            >
              {busy && (
                <LoaderCircleIcon className="motion-safe:animate-spin" />
              )}
              Discard
            </Button>
          </footer>
        </>
      )}
    </Frame>
  )
}
export const changesView = componentOf(Token, Changes)
