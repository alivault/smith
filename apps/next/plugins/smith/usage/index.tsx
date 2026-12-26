import type { WorkspaceId } from "@earendil-works/pi-roam/v1"
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { useEffect, useState } from "react"
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers"
import { ExternalLinkIcon } from "../ui/icons.ts"
import { RowHeading, RowList, RowNote } from "../ui/rows.tsx"
import { cn } from "../ui/utils.ts"
import { ProviderUsage } from "./contract.ts"
import styles from "./usage.module.css"
import { passed, resetsIn, usedNow, type Window } from "./windows.ts"

type Answer = { name: string; windows: Window[]; page?: string }
const every = 60_000

/** The usage of a provider, asked again each minute while it is shown. */
export function useUsage(
  workspace: WorkspaceId,
  agents: "own" | "new",
  provider: string | undefined
) {
  const hold = useHeld(ProviderUsage, { workspace, agents }, [])
  const api = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(api)
  const [state, setState] = useState<{ provider: string; answer: Answer }>()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!api || !provider) return
    let live = true
    let again: ReturnType<typeof setTimeout> | undefined
    const ask = async (first = false) => {
      if (document.hidden) return
      const result = await overlap((ctx) =>
        api.plain.read({ provider: provider as never }, ctx)
      )
      if (!live) return
      setNow(Date.now())
      if (result.kind === "done") setState({ provider, answer: result.value })
      // The first question after a start can miss. Don't wait a minute then.
      const nothing =
        result.kind !== "done" ||
        (!result.value.windows.length && !result.value.page)
      if (first && nothing) again = setTimeout(() => void ask(), 12_000)
    }
    void ask(true)
    const timer = setInterval(() => void ask(), every)
    const shown = () => void ask()
    document.addEventListener("visibilitychange", shown)
    return () => {
      live = false
      clearInterval(timer)
      clearTimeout(again)
      document.removeEventListener("visibilitychange", shown)
    }
  }, [api, overlap, provider])
  return state?.provider === provider
    ? { answer: state?.answer, now }
    : undefined
}

export const round = (value: number) => `${Math.round(value)}%`

export function Bar({ window, now }: { window: Window; now: number }) {
  const used = usedNow(window, now)
  const pace = passed(window, now)
  // Ahead of pace: at this rate the limit comes before the reset.
  const ahead = pace === undefined ? used >= 80 : used > pace && used >= 10
  return (
    <span aria-hidden="true" className={styles.track}>
      <span
        className={cn(styles.used, ahead && styles.ahead)}
        style={{ inlineSize: `${used}%` }}
      />
      {pace !== undefined && (
        <span
          className={styles.pace}
          style={{ insetInlineStart: `${pace}%` }}
        />
      )}
    </span>
  )
}

const legend =
  "The line shows how much of the time has passed. Yellow means you are using it faster than that."

export const PageLink = ({ href }: { href: string }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    className="inline-flex w-fit items-center gap-1 text-sm font-medium text-primary no-underline hover:underline pointer-coarse:min-h-10"
  >
    Open its usage page
    <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
  </a>
)

export function Windows({
  windows,
  now,
}: {
  windows: readonly Window[]
  now: number
}) {
  return windows.map((each) => {
    const left = resetsIn(each.at, now)
    return (
      <div
        key={each.label}
        className="flex min-w-0 flex-col gap-1"
        title={
          passed(each, now) === undefined
            ? undefined
            : `The line: ${round(passed(each, now)!)} of the time has passed`
        }
      >
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate">{each.label}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {left && `resets ${left === "now" ? "now" : `in ${left}`}`}
          </span>
          <span className="font-medium tabular-nums">
            {round(usedNow(each, now))}
          </span>
        </span>
        <Bar window={each} now={now} />
      </div>
    )
  })
}

/** The limits of every subscription at a place, for its Models page. */
export function UsageSettings({ workspace }: { workspace: WorkspaceId }) {
  const models = useSessionModels(workspace, "new")
  if (models.kind !== "ready") return null
  return (
    <section data-smith-usage-settings="" className={styles.settings}>
      <RowHeading>Usage limits</RowHeading>
      <RowList>
        {models.rows.map((row) => (
          <SettingsRow
            key={row.provider}
            workspace={workspace}
            provider={row.provider}
          />
        ))}
      </RowList>
      <RowNote>{legend}</RowNote>
    </section>
  )
}
function SettingsRow({
  workspace,
  provider,
}: {
  workspace: WorkspaceId
  provider: string
}) {
  const usage = useUsage(workspace, "new", provider)
  if (!usage?.answer) return null
  const { answer, now } = usage
  if (!answer.windows.length && !answer.page) return null
  return (
    <li className="flex min-w-0 flex-col gap-2.5 px-3 py-3 text-sm">
      <span className="font-medium">{answer.name}</span>
      <Windows windows={answer.windows} now={now} />
      {answer.page && <PageLink href={answer.page} />}
    </li>
  )
}
