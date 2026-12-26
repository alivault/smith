import {
  type Context,
  type SessionId,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import type { Location } from "@earendil-works/pi-roam/v1/harness"
import {
  componentOf,
  plugin,
  useAction,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import { type ReactNode, useEffect, useEffectEvent, useState } from "react"
import { BranchPull } from "../github/create-pull.tsx"
import { Button } from "../ui/button.tsx"
import { Checkbox } from "../ui/checkbox.tsx"
import { footer, Frame, Said } from "../ui/frame.tsx"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CloudDownloadIcon,
  GitBranchIcon,
  GitCommitIcon,
  LoaderCircleIcon,
  PlusIcon,
  Undo2Icon,
} from "../ui/icons.ts"
import { ErrorLine, SearchField } from "../ui/rows.tsx"
import { Textarea } from "../ui/textarea.tsx"
import { TitleTooltip, TooltipProvider } from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"
import { WriteButton } from "../writing/button.tsx"
import { type Act, History, type Working } from "./contract.ts"
import { branchName, type FileState } from "./status.ts"

type Where = { session: SessionId; location: Location }
// From lib/conversation-patch.mjs, above the host's changes.
const Token = plugin("alivault.smith").component<Where>("git-bar")

/** Tells the panes that show this repository to read it again. */
export const gitEvent = "smith-git-changed"
export const gitChanged = () => window.dispatchEvent(new Event(gitEvent))

const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`

/** The working copy, read again as it changes here or a person comes back. */
export function useWorking({ session, location }: Where) {
  const hold = useHeld(History, { session }, [])
  const api = hold.kind === "ready" ? hold.held : undefined
  const read = useAction(api)
  const write = useAction(api)
  const [data, setData] = useState<Working>()
  const [running, setRunning] = useState<Act["kind"]>()
  const [said, setSaid] = useState<{ text: string; bad: boolean }>()
  const load = useEffectEvent(async (signal: AbortSignal) => {
    if (!api || document.hidden) return
    const result = await read.overlap((ctx: Context) =>
      api.plain.status({ at: location }, withAbortSignal(signal, ctx))
    )
    if (signal.aborted) return
    const next = result.kind === "done" ? result.value : undefined
    const before = data
    setData(next)
    // Changed by an agent, a terminal or an editor: read the diffs again too.
    if (before && next && JSON.stringify(before) !== JSON.stringify(next))
      gitChanged()
  })
  useEffect(() => {
    if (!api) return
    let request = new AbortController()
    const again = () => {
      request.abort()
      request = new AbortController()
      void load(request.signal)
    }
    again()
    const timer = setInterval(again, 10_000)
    window.addEventListener("focus", again)
    window.addEventListener(gitEvent, again)
    return () => {
      request.abort()
      clearInterval(timer)
      window.removeEventListener("focus", again)
      window.removeEventListener(gitEvent, again)
    }
  }, [api])
  // What worked is said for a moment. What didn't stays until it is read.
  useEffect(() => {
    if (!said || said.bad) return
    const timer = setTimeout(() => setSaid(undefined), 6000)
    return () => clearTimeout(timer)
  }, [said])
  /** Runs one action. Answers why it did not work, if it didn't. */
  async function act(next: Act, quiet = false) {
    if (!api || running) return "Another Git action is running."
    setRunning(next.kind)
    setSaid(undefined)
    const result = await write.overlap((ctx: Context) =>
      api.plain.act({ at: location, act: next }, ctx)
    )
    setRunning(undefined)
    gitChanged()
    if (result.kind === "done") {
      setSaid({ text: result.value, bad: false })
      return
    }
    const why =
      result.kind === "failed" ? result.error : "The action was cut off."
    if (!quiet) setSaid({ text: why, bad: true })
    return why
  }
  return {
    session,
    location,
    data,
    running,
    said,
    act,
    clear: () => setSaid(undefined),
  }
}
type Repo = ReturnType<typeof useWorking>

export function GitBar(where: Where) {
  const repo = useWorking(where)
  const { data, running, said, act } = repo
  const [open, setOpen] = useState<"branch" | "commit" | "force">()
  const [message, setMessage] = useState("")
  if (!data) return null
  const { branch, upstream, ahead, behind, files, remote } = data
  const close = () => setOpen(undefined)
  const diverged = ahead > 0 && behind > 0
  const unpublished = !!branch && !!remote && !upstream
  return (
    <TooltipProvider>
      <div
        data-smith-ui=""
        data-smith-git=""
        className="@container/git shrink-0 border-b border-border font-sans text-sm"
      >
        <div className="flex min-w-0 items-center gap-1.5 px-2 py-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="min-w-0 shrink justify-start gap-1.5 px-2 pointer-coarse:h-10"
            aria-label={`Branch: ${branch || "none"}`}
            title={upstream ? `${branch} → ${upstream}` : branch}
            onClick={() => setOpen("branch")}
          >
            <GitBranchIcon className="text-muted-foreground" />
            <span className="truncate">{branch || "No branch"}</span>
            <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          </Button>
          <span className="flex-1" />
          {files.length > 0 && (
            <Tool
              label={`Commit ${plural(files.length, "changed file")}…`}
              icon={<GitCommitIcon />}
              onClick={() => setOpen("commit")}
              disabled={!!running}
              busy={running === "commit"}
            >
              Commit
            </Tool>
          )}
          {behind > 0 && !diverged && (
            <Tool
              label={`Pull ${plural(behind, "commit")}`}
              icon={<ArrowDownIcon />}
              onClick={() => void act({ kind: "pull" })}
              disabled={!!running}
              busy={running === "pull"}
              count={behind}
            >
              Pull
            </Tool>
          )}
          {(unpublished || (ahead > 0 && !diverged)) && (
            <Tool
              label={
                unpublished
                  ? `Publish ${branch} to ${remote}`
                  : `Push ${plural(ahead, "commit")}`
              }
              icon={<ArrowUpIcon />}
              onClick={() => void act({ kind: "push" })}
              disabled={!!running}
              busy={running === "push"}
              count={unpublished ? undefined : ahead}
            >
              {unpublished ? "Publish" : "Push"}
            </Tool>
          )}
          {diverged && (
            <Tool
              label={`${ahead} to push and ${behind} to pull. Force push…`}
              icon={<ArrowUpIcon />}
              onClick={() => setOpen("force")}
              disabled={!!running}
              busy={running === "push"}
            >
              Force push
            </Tool>
          )}
          {remote && branch && (
            <BranchPull
              session={where.session}
              location={where.location}
              mark={`${branch}\n${upstream}\n${ahead}`}
            />
          )}
          {remote && (
            <TitleTooltip title="Fetch from the remote" side="bottom">
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground pointer-coarse:size-10"
                aria-label="Fetch"
                disabled={!!running}
                onClick={() => void act({ kind: "fetch" })}
              >
                {running === "fetch" ? (
                  <LoaderCircleIcon className="motion-safe:animate-spin" />
                ) : (
                  <CloudDownloadIcon />
                )}
              </Button>
            </TitleTooltip>
          )}
        </div>
        <Said said={said} onClear={repo.clear} />
        {open === "branch" && (
          <Branches repo={repo} data={data} onClose={close} />
        )}
        {open === "commit" && files.length > 0 && (
          <Commit
            repo={repo}
            data={data}
            message={message}
            setMessage={setMessage}
            onClose={close}
          />
        )}
        {open === "force" && <Force repo={repo} data={data} onClose={close} />}
      </div>
    </TooltipProvider>
  )
}

function Tool({
  label,
  icon,
  busy,
  count,
  children,
  ...props
}: {
  label: string
  icon: ReactNode
  busy: boolean
  count?: number | undefined
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <TitleTooltip title={label} side="bottom">
      <Button
        variant="outline"
        size="sm"
        aria-label={label}
        className="shrink-0 gap-1.5 pointer-coarse:h-10"
        {...props}
      >
        {busy ? (
          <LoaderCircleIcon className="motion-safe:animate-spin" />
        ) : (
          icon
        )}
        <span className="hidden @[21rem]/git:inline">{children}</span>
        {count !== undefined && (
          <span className="text-muted-foreground tabular-nums">{count}</span>
        )}
      </Button>
    </TitleTooltip>
  )
}

type Dialog = { repo: Repo; data: Working; onClose: () => void }

function Branches({ repo, data, onClose }: Dialog) {
  const [query, setQuery] = useState("")
  const [error, setError] = useState<string>()
  const name = query.trim()
  const found = data.branches.filter((branch) =>
    branch.toLowerCase().includes(name.toLowerCase())
  )
  const busy = repo.running !== undefined
  return (
    <Frame title="Switch branch" onClose={onClose} busy={busy} phone="full">
      {(close) => {
        const go = async (act: Act) => {
          const why = await repo.act(act, true)
          if (why) setError(why)
          else close()
        }
        return (
          <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
            <SearchField
              placeholder="Find or create a branch"
              value={query}
              onChange={(next) => {
                setQuery(next)
                setError(undefined)
              }}
            />
            <ErrorLine {...(error ? { text: error } : {})} />
            <ul className="m-0 flex min-h-0 list-none flex-col overflow-y-auto overscroll-contain p-0">
              {name && !data.branches.includes(name) && branchName(name) && (
                <BranchRow
                  icon={<PlusIcon />}
                  disabled={busy}
                  onClick={() => void go({ kind: "create", branch: name })}
                >
                  Create <strong className="font-medium">{name}</strong>
                </BranchRow>
              )}
              {found.slice(0, 200).map((branch) => (
                <BranchRow
                  key={branch}
                  current={branch === data.branch}
                  icon={
                    branch === data.branch ? <CheckIcon /> : <GitBranchIcon />
                  }
                  disabled={busy}
                  onClick={() =>
                    branch === data.branch
                      ? close()
                      : void go({ kind: "switch", branch })
                  }
                >
                  {branch}
                </BranchRow>
              ))}
              {!found.length && !branchName(name) && (
                <li className="py-4 text-center text-muted-foreground">
                  Git does not allow that branch name.
                </li>
              )}
            </ul>
          </div>
        )
      }}
    </Frame>
  )
}
function BranchRow({
  icon,
  current,
  disabled,
  onClick,
  children,
}: {
  icon: ReactNode
  current?: boolean
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <li>
      <Button
        variant="ghost"
        className="h-9 w-full justify-start gap-2 px-2 font-normal pointer-coarse:h-11 [&>svg]:text-muted-foreground"
        aria-current={current || undefined}
        disabled={disabled}
        onClick={onClick}
      >
        {icon}
        <span className="min-w-0 truncate">{children}</span>
      </Button>
    </li>
  )
}

const letters: Record<FileState["kind"], [letter: string, tone: string]> = {
  new: ["A", "text-success"],
  changed: ["M", "text-warning"],
  deleted: ["D", "text-destructive"],
  renamed: ["R", "text-primary"],
  conflict: ["!", "text-destructive"],
}

function Commit({
  repo,
  data,
  onClose,
  message,
  setMessage,
}: Dialog & {
  /** Kept while the dialog is closed, to look at the changes again. */
  message: string
  setMessage: (message: string) => void
}) {
  const { files, branch, remote } = data
  // What a person staged is what they mean to commit. Else everything.
  const [left, setLeft] = useState(
    () =>
      new Set(
        files.some((file) => file.staged)
          ? files.filter((file) => !file.staged).map((file) => file.path)
          : []
      )
  )
  const [error, setError] = useState<string>()
  const [discarding, setDiscarding] = useState<string>()
  const chosen = files.filter((file) => !left.has(file.path))
  const busy = repo.running !== undefined
  const conflict = files.some((file) => file.kind === "conflict")
  const ready = !busy && chosen.length > 0 && !!message.trim()
  const toggle = (path: string, on: boolean) => {
    const next = new Set(left)
    if (on) next.delete(path)
    else next.add(path)
    setLeft(next)
  }
  return (
    <Frame title="Commit" onClose={onClose} busy={busy} phone="full">
      {(close) => {
        const commit = async (push: boolean) => {
          setError(undefined)
          const why = await repo.act(
            {
              kind: "commit",
              message: message.trim(),
              paths: chosen.map((file) => file.path),
              push,
            },
            true
          )
          if (why) return setError(why)
          setMessage("")
          close()
        }
        return (
          <>
            <div className="flex min-h-0 flex-1 flex-col gap-3 px-4">
              <Textarea
                autoFocus
                aria-label="Commit message"
                placeholder={`Message for ${branch || "this commit"}`}
                value={message}
                rows={3}
                className="max-h-40 shrink-0"
                onChange={(event) => setMessage(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey) &&
                    ready
                  ) {
                    event.preventDefault()
                    void commit(false)
                  }
                }}
              />
              <div className="-my-1 flex min-h-6 items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2.5 px-1 text-xs text-muted-foreground">
                  <Checkbox
                    checked={chosen.length === files.length}
                    indeterminate={
                      chosen.length > 0 && chosen.length < files.length
                    }
                    onCheckedChange={(on) =>
                      setLeft(new Set(on ? [] : files.map((file) => file.path)))
                    }
                  />
                  {chosen.length} of {plural(files.length, "file")}
                  {data.more && ", more are not listed"}
                </label>
                <WriteButton
                  session={repo.session}
                  disabled={busy || !chosen.length || !!message.trim()}
                  write={(api, ctx) =>
                    api.commit(
                      {
                        at: repo.location,
                        paths: chosen.map((file) => file.path),
                      },
                      ctx
                    )
                  }
                  onText={({ title }) => setMessage(title)}
                  onError={setError}
                />
              </div>
              <ul className="m-0 -mt-1 flex min-h-0 list-none flex-col overflow-y-auto overscroll-contain rounded-lg border border-border p-1">
                {files.map((file) => {
                  const [letter, tone] = letters[file.kind]
                  const at = file.path.lastIndexOf("/") + 1
                  return (
                    <li
                      key={file.path}
                      className="group/file flex min-w-0 items-center rounded-md hover:bg-muted/60"
                    >
                      <label className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-1.5 pointer-coarse:min-h-11">
                        <Checkbox
                          aria-label={file.path}
                          checked={!left.has(file.path)}
                          onCheckedChange={(on) => toggle(file.path, on)}
                        />
                        <span
                          className={cn(
                            "w-3 shrink-0 text-center font-mono text-xs font-semibold",
                            tone
                          )}
                          title={file.kind}
                        >
                          {letter}
                        </span>
                        <span
                          className="flex min-w-0 text-[0.8125rem]"
                          title={
                            file.from
                              ? `${file.from} → ${file.path}`
                              : file.path
                          }
                        >
                          <span className="shrink-0">
                            {file.path.slice(at)}
                          </span>
                          <span className="ms-2 min-w-0 truncate text-muted-foreground">
                            {file.path.slice(0, at).replace(/\/$/, "")}
                          </span>
                        </span>
                      </label>
                      {discarding === file.path ? (
                        <Button
                          variant="destructive"
                          size="xs"
                          className="me-1 pointer-coarse:h-9"
                          disabled={busy}
                          onBlur={() => setDiscarding(undefined)}
                          autoFocus
                          onClick={async () => {
                            setDiscarding(undefined)
                            const why = await repo.act(
                              {
                                kind: "discard",
                                path: file.path,
                                confirmed: true,
                              },
                              true
                            )
                            setError(why)
                          }}
                        >
                          Discard changes?
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="me-1 text-muted-foreground opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100 pointer-coarse:size-9 pointer-coarse:opacity-100"
                          aria-label={`Discard changes in ${file.path}`}
                          title="Discard changes…"
                          disabled={busy}
                          onClick={() => setDiscarding(file.path)}
                        >
                          <Undo2Icon />
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
              {conflict && (
                <p className="m-0 text-xs text-warning">
                  Files marked ! have conflicts. Committing marks them as
                  resolved.
                </p>
              )}
              <ErrorLine {...(error ? { text: error } : {})} />
            </div>
            <footer className={footer}>
              {remote && branch && (
                <Button
                  variant="outline"
                  className="pointer-coarse:h-10"
                  disabled={!ready}
                  onClick={() => void commit(true)}
                >
                  Commit and push
                </Button>
              )}
              <Button
                className="pointer-coarse:h-10"
                disabled={!ready}
                onClick={() => void commit(false)}
              >
                {busy && (
                  <LoaderCircleIcon className="motion-safe:animate-spin" />
                )}
                Commit
              </Button>
            </footer>
          </>
        )
      }}
    </Frame>
  )
}

function Force({ repo, data, onClose }: Dialog) {
  const { branch, upstream, ahead, behind } = data
  const busy = repo.running !== undefined
  return (
    <Frame title="Force push?" onClose={onClose} busy={busy}>
      {(close) => (
        <>
          <p className="m-0 px-4 leading-5 text-muted-foreground">
            {upstream} has {plural(behind, "commit")} that {branch} doesn't.
            Force pushing replaces them with your {plural(ahead, "commit")}. It
            stops if someone pushed since your last fetch.
          </p>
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
                await repo.act({ kind: "push", force: true })
                close()
              }}
            >
              Force push
            </Button>
          </footer>
        </>
      )}
    </Frame>
  )
}
export const gitBar = componentOf(Token, GitBar)
