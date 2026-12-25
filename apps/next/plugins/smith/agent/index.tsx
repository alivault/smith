import { ProfileInfo } from "../profiles/contract.ts"
import { smithKeys, usePaneShortcuts } from "../shortcuts.ts"
import {
  type FacetSelf,
  idOf,
  NO_TIME,
  type SessionId,
  type ThingListRow,
} from "@earendil-works/pi-roam/v1"
import {
  AgentsFilesKind,
  InstructionsKind,
} from "@earendil-works/pi-roam/v1/prompt"
import {
  AgentConversation,
  ConversationChoice,
  type SubagentRow,
} from "@earendil-works/pi-roam/v1/sessions"
import {
  command,
  type ConversationView,
  inEffectOf,
  plugin,
  useCommand,
  useAction,
  useHeld,
  useThing,
  useThings,
} from "@earendil-works/pi-roam/v1/web"
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers"
import {
  useConversationLocation,
  useSessionAgent,
} from "@earendil-works/pi-roam/v1/web/sessions"
import {
  sidePart,
  type SideCommandsProps,
  type SidePartProps,
  useOpenConversation,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { type ReactNode, useState, useEffect } from "react"
import { smith } from "../plugin.ts"
import { Button } from "../ui/button.tsx"
import {
  TitleTooltip,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../ui/tooltip.tsx"
import {
  BotIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  FileTextIcon,
  FolderIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from "../ui/icons.ts"
import { cn } from "../ui/utils.ts"

const labels = smith.messages(
  { en: { title: "Agent", open: "Open agent panel" } },
  "agent"
)
export const AgentPane = plugin("alivault.smith").sidePart<undefined>("agent")
function AgentIcon() {
  return <BotIcon aria-hidden="true" size={16} />
}
const openAgent = {
  id: smith.id("open-agent"),
  keys: smithKeys("shift+a"),
  title: labels.message("open"),
  icon: AgentIcon,
}
function Commands({ open }: SideCommandsProps<undefined>) {
  usePaneShortcuts()
  useCommand(openAgent, () => open())
  return null
}
export function registerAgent(self: FacetSelf) {
  command(self, openAgent)
  return {
    translations: labels.translations,
    part: sidePart({
      token: AgentPane,
      title: labels.message("title"),
      icon: AgentIcon,
      component: Agent,
      commands: Commands,
      placement: "beside",
    }),
  }
}

type Props = SidePartProps<undefined>
function Agent(props: Props) {
  return (
    <TooltipProvider>
      <div
        data-smith-ui=""
        className="min-h-0 min-w-0 flex-1 overflow-y-auto font-sans text-sm [overflow-wrap:anywhere] text-foreground"
      >
        <Subagents session={props.session} />
        <Model {...props} />
        <Access session={props.session} key={props.session} />
        <Instructions {...props} />
      </div>
    </TooltipProvider>
  )
}

function Section({
  title,
  summary,
  children,
}: {
  title: string
  summary?: string | number | undefined
  children: ReactNode
}) {
  const [open, setOpen] = useState(true)
  return (
    <section
      className="border-0 border-b border-solid border-border/70"
      aria-label={title}
    >
      <div className="flex min-h-10 items-center gap-2 pr-2 pl-1.5">
        <h3 className="m-0 min-w-0 flex-1">
          <TitleTooltip
            title={summary == null ? title : `${title} · ${summary}`}
            openWhen={(trigger) => {
              const label = trigger.querySelector("[data-agent-summary]")
              return !!label && label.scrollWidth > label.clientWidth
            }}
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={open}
              aria-label={summary == null ? title : `${title} ${summary}`}
              onClick={() => setOpen(!open)}
              className="flex h-auto w-full min-w-0 cursor-pointer justify-start gap-1.5 rounded-md border-0 bg-transparent py-1.5 pr-1 pl-1.5 text-left font-normal [overflow-wrap:anywhere] focus-visible:ring-inset aria-expanded:bg-transparent aria-expanded:text-muted-foreground hover:aria-expanded:bg-muted/50 pointer-coarse:min-h-11 pointer-coarse:flex-wrap"
            >
              <ChevronRightIcon
                aria-hidden="true"
                className={cn(
                  "size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
                  open && "rotate-90"
                )}
              />
              <span className="max-w-[calc(100%_-_1.25rem)] min-w-0 shrink-0 text-xs font-bold tracking-[0.04em] whitespace-normal text-muted-foreground uppercase">
                {title}
              </span>
              {summary != null && (
                <span
                  className="min-w-0 truncate text-xs text-muted-foreground tabular-nums pointer-coarse:whitespace-normal"
                  data-agent-summary=""
                >
                  {summary}
                </span>
              )}
            </Button>
          </TitleTooltip>
        </h3>
      </div>
      {open && (
        <div className="grid min-w-0 grid-cols-1 gap-0.5 px-2 pb-3">
          {children}
        </div>
      )}
    </section>
  )
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 px-1.5 text-xs leading-relaxed text-muted-foreground">
      {children}
    </p>
  )
}

function Disclosure({
  title,
  icon: Icon,
  children,
}: {
  title: ReactNode
  icon?: LucideIcon
  children: ReactNode
}) {
  return (
    <details className="group/detail min-w-0">
      <summary className="box-border flex min-h-7 cursor-pointer list-none items-center gap-2 rounded-md px-1.5 py-1 text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        {Icon && (
          <Icon
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        )}
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere] tabular-nums">
          {title}
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/detail:rotate-90 motion-reduce:transition-none"
        />
      </summary>
      {children}
    </details>
  )
}
function Facts({ children }: { children: ReactNode }) {
  return (
    <dl className="m-0 grid min-w-0 grid-cols-2 gap-x-2 gap-y-1 px-1.5 py-1 text-xs leading-5 tabular-nums select-text [&>dd]:m-0 [&>dd]:text-right [&>dt]:text-muted-foreground">
      {children}
    </dl>
  )
}

function Subagents({ session }: { session: SessionId }) {
  const hold = useSessionAgent(session, ["subagents", "archivedSubagents"])
  if (hold.kind !== "ready")
    return (
      <Section title="Subagents">
        <Note>
          {hold.kind === "loading" ? "Loading…" : "Subagents unavailable"}
        </Note>
      </Section>
    )
  const { subagents, archivedSubagents } = hold.held.data
  const rows = subagents.rows
  const running = rows.filter((row) => row.run.kind === "busy").length
  return (
    <Section
      title="Subagents"
      summary={
        running ? `${running} running · ${rows.length} total` : rows.length
      }
    >
      {rows.length === 0 && <Note>No active subagents</Note>}
      {rows.map((row) => (
        <AgentRow key={row.conversation} row={row} />
      ))}
      {archivedSubagents.rows.length > 0 && (
        <Disclosure title={`Archived (${archivedSubagents.rows.length})`}>
          {archivedSubagents.rows.map((row) => (
            <AgentRow key={row.conversation} row={row} />
          ))}
        </Disclosure>
      )}
    </Section>
  )
}

function AgentRow({ row }: { row: SubagentRow }) {
  const open = useOpenConversation()
  const status =
    row.run.kind === "busy"
      ? "Running"
      : row.run.kind === "idle"
        ? row.lastActivityAt === NO_TIME
          ? "Starting"
          : "Idle"
        : row.run.kind === "stopped"
          ? "Stopped"
          : "Failed"
  const failure =
    row.run.kind === "failed" ? (row.run.detail ?? row.run.reason) : undefined
  const model = [
    row.model?.model,
    row.model?.thinking,
    row.forked ? "fork" : null,
  ]
    .filter(Boolean)
    .join(" · ")
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={!open}
            onClick={() => open?.(row.conversation)}
            className="flex h-auto w-full min-w-0 cursor-pointer items-start justify-start gap-2 rounded-md border-0 bg-transparent px-1.5 py-1.5 text-left font-normal text-foreground hover:bg-muted/50"
          />
        }
      >
        <span
          aria-hidden="true"
          className="mt-0.5 flex size-4 shrink-0 items-center justify-center"
        >
          {row.run.kind === "busy" ? (
            <LoaderCircleIcon className="size-3.5 animate-spin text-primary motion-reduce:animate-none" />
          ) : row.run.kind === "failed" ? (
            <CircleAlertIcon className="size-3.5 text-destructive" />
          ) : (
            <span
              className={cn(
                "size-2 rounded-full",
                status === "Idle" ? "bg-primary" : "bg-muted-foreground/40"
              )}
            />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs text-muted-foreground">
          <span className="truncate text-sm font-medium text-foreground pointer-coarse:whitespace-normal">
            {row.name}
          </span>
          <span className="truncate pointer-coarse:whitespace-normal">
            {status}
            {model && ` · ${model}`}
          </span>
          {row.location && (
            <span className="flex min-w-0 items-center gap-1">
              <FolderIcon className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {row.location.folder.split("/").filter(Boolean).at(-1) ?? "/"}
              </span>
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {[row.name, failure, model, row.location?.folder]
          .filter(Boolean)
          .join("\n")}
      </TooltipContent>
    </Tooltip>
  )
}

function Access({ session }: { session: SessionId }) {
  const hold = useHeld(ProfileInfo, { session }, [])
  const api = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(api)
  const [name, setName] = useState<string>()
  useEffect(() => {
    if (!api) return
    let live = true
    void overlap((ctx) => api.plain.inspect({}, ctx)).then((result) => {
      if (live)
        setName(
          result.kind === "done"
            ? result.value.preset
              ? `${result.value.preset} (${result.value.name})`
              : result.value.name
            : undefined
        )
    })
    return () => {
      live = false
    }
  }, [api, overlap])
  if (!api || !name) return null
  const restricted = name !== "full" && name !== "unbound"
  return (
    <Section title="Tool profile" summary={restricted ? name : "Full access"}>
      <Note>
        {name === "researcher-web"
          ? "Read-only tools and approved HTTPS sites. The shell stays offline."
          : name === "builder" || name.endsWith(" (builder)")
            ? "Files and unsandboxed shell. No browser or agent management tools."
            : restricted
              ? "Offline · read-only tools. Shell writes and network access are blocked. Applies to all branches."
              : "Uses the tools enabled for this agent."}
      </Note>
    </Section>
  )
}

function Model({ session, conversation }: Props) {
  const choice = useHeld(ConversationChoice, { session, conversation }, [
    "model",
  ])
  const models = useSessionModels(session, "own")
  const model = choice.kind === "ready" ? choice.held.data.model : null
  const provider =
    models.kind === "ready"
      ? models.rows.find((row) => row.provider === model?.provider)
      : undefined
  const size = provider?.models.find(
    (item) => item.model === model?.model
  )?.contextWindow
  return (
    <Section title="Model" summary={model?.model}>
      {model ? (
        <Facts>
          {provider && (
            <>
              <dt>Provider</dt>
              <dd>{provider.name}</dd>
            </>
          )}
          <dt>Thinking</dt>
          <dd>{model.thinking}</dd>
          {size !== undefined && (
            <>
              <dt>Context window</dt>
              <dd>{size.toLocaleString()} tokens</dd>
            </>
          )}
        </Facts>
      ) : (
        <Note>
          {choice.kind === "loading"
            ? "Loading…"
            : choice.kind === "ready"
              ? "No model selected"
              : "Model unavailable"}
        </Note>
      )}
      <Usage session={session} conversation={conversation} size={size} />
    </Section>
  )
}

function Usage({
  session,
  conversation,
  size,
}: Pick<Props, "session" | "conversation"> & { size: number | undefined }) {
  const feed = useHeld(AgentConversation, { session, conversation }, ["view"])
  if (feed.kind !== "ready") return null
  // The public contract transports Durable's ConversationView as unknown. Use only
  // committed ledger totals, never a sum over the partial transcript window.
  const view = feed.held.data.view as ConversationView | null
  const ledger = view?.docs?.["pi.usage"]
  if (!ledger) return null
  let input = 0,
    output = 0,
    read = 0,
    written = 0,
    cost = 0
  for (const bucket of [ledger.models, ledger.tools]) {
    if (!bucket || typeof bucket !== "object") continue
    for (const value of Object.values(bucket)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue
      const usage = value as Record<string, unknown>
      if (
        typeof usage.input !== "number" ||
        typeof usage.output !== "number" ||
        typeof usage.cacheRead !== "number" ||
        typeof usage.cacheWrite !== "number"
      )
        return null
      input += usage.input
      output += usage.output
      read += usage.cacheRead
      written += usage.cacheWrite
      const price = usage.cost
      if (
        price &&
        typeof price === "object" &&
        "total" in price &&
        typeof price.total === "number"
      )
        cost += price.total
    }
  }
  const total = input + output + read + written
  if (!total) return null
  // Only use the newest measured prompt; this is not an estimate of the next one.
  const answer = view?.entries
    ?.findLast((entry) => entry.model?.some((m) => m.role === "assistant"))
    ?.model?.findLast((m) => m.role === "assistant")
  const usage = answer?.role === "assistant" ? answer.usage : undefined
  const prompt = usage ? usage.input + usage.cacheRead + usage.cacheWrite : 0
  return (
    <>
      {prompt > 0 && (
        <div className="px-1.5 py-1 text-xs tabular-nums">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="text-muted-foreground">Last prompt</span>
            <span>{prompt.toLocaleString()} tokens</span>
          </div>
          {size && size > 0 ? (
            <div
              role="progressbar"
              aria-label="Last prompt relative to selected context window"
              aria-valuemin={0}
              aria-valuenow={Math.min(prompt, size)}
              aria-valuemax={size}
              aria-valuetext={`${prompt.toLocaleString()} of ${size.toLocaleString()} tokens`}
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.min(100, (prompt * 100) / size)}%` }}
              />
            </div>
          ) : null}
        </div>
      )}
      <Disclosure
        title={`Conversation · ${total.toLocaleString()} tokens${cost > 0 ? ` · $${cost.toFixed(3)}` : ""}`}
      >
        <Facts>
          <dt>Uncached input</dt>
          <dd>{input.toLocaleString()}</dd>
          <dt>Cache read</dt>
          <dd>{read.toLocaleString()}</dd>
          <dt>Cache write</dt>
          <dd>{written.toLocaleString()}</dd>
          <dt>Output</dt>
          <dd>{output.toLocaleString()}</dd>
        </Facts>
      </Disclosure>
    </>
  )
}

function Instructions({ session, conversation }: Props) {
  const list = useThings(session, { kind: InstructionsKind })
  const location = useConversationLocation(session, conversation)
  const rows =
    list.kind === "ready"
      ? list.rows.filter((row) => row.available && !row.hidden && row.letIn)
      : []
  return (
    <Section title="Instructions">
      {location.kind === "ready" && location.chosen && (
        <Disclosure
          icon={FolderIcon}
          title={
            <span className="flex items-baseline gap-1.5">
              <span className="shrink-0">Folder</span>
              <code
                title={location.chosen.folder}
                className="min-w-0 truncate font-mono text-xs text-muted-foreground"
              >
                {location.chosen.folder.split(/[\\/]/).filter(Boolean).at(-1) ??
                  location.chosen.folder}
              </code>
            </span>
          }
        >
          <code className="block min-w-0 rounded-md bg-muted/50 p-2 font-mono text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap select-text">
            {location.chosen.folder}
          </code>
        </Disclosure>
      )}
      <AgentsFiles session={session} />
      {list.kind !== "ready" ? (
        <Note>
          {list.kind === "loading" ? "Loading…" : "Instructions unavailable"}
        </Note>
      ) : rows.length === 0 ? (
        <Note>No visible workspace instructions</Note>
      ) : (
        rows.map((row) => (
          <Instruction key={row.thing} session={session} row={row} />
        ))
      )}
    </Section>
  )
}

function Instruction({
  session,
  row,
}: {
  session: SessionId
  row: ThingListRow
}) {
  const hold = useThing(
    InstructionsKind,
    session,
    idOf(InstructionsKind, row),
    ["text"]
  )
  return (
    <Disclosure title={row.name} icon={FileTextIcon}>
      <pre className="m-0 min-w-0 rounded-md bg-muted/50 p-2 font-mono text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap select-text [tab-size:4]">
        {hold.kind === "ready"
          ? hold.held.data.text || "Empty"
          : hold.kind === "loading"
            ? "Loading…"
            : "Instructions unavailable"}
      </pre>
    </Disclosure>
  )
}

function AgentsFiles({ session }: { session: SessionId }) {
  const list = useThings(session, { kind: AgentsFilesKind })
  const row =
    list.kind === "ready"
      ? inEffectOf(list.rows, AgentsFilesKind.name)
      : undefined
  const hold = useThing(
    AgentsFilesKind,
    session,
    row ? idOf(AgentsFilesKind, row) : undefined,
    ["workingFolder", "machineGlobal", "serverGlobal"]
  )
  if (!row || hold.kind !== "ready") return null
  const settings = hold.held.data
  return (
    <Disclosure title="AGENTS.md sources" icon={FileTextIcon}>
      <Facts>
        <dt>Working folder and parents</dt>
        <dd>{settings.workingFolder ? "On" : "Off"}</dd>
        <dt>Machine global</dt>
        <dd>{settings.machineGlobal ? "On" : "Off"}</dd>
        <dt>Server global</dt>
        <dd>{settings.serverGlobal ? "On" : "Off"}</dd>
      </Facts>
    </Disclosure>
  )
}
