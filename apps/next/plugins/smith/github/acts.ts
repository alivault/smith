import type { Context } from "@earendil-works/pi-roam/v1"
import { useAction } from "@earendil-works/pi-roam/v1/web"
import { useEffect, useState } from "react"
import type { Outcome } from "../ui/frame.tsx"
import type { PullAct } from "./contract.ts"
import type { RepoProps } from "./index.tsx"

/** Runs one action at a time, and says what became of it. */
export function useGitHubActs({
  at,
  api,
  repo,
  account,
  onDone,
}: Pick<RepoProps, "at" | "api"> & {
  repo: string
  account: string
  onDone: (act: PullAct) => void
}) {
  const action = useAction()
  const [running, setRunning] = useState<PullAct["kind"]>()
  const [said, setSaid] = useState<Outcome>()
  useEffect(() => {
    if (!said || said.bad) return
    const timer = setTimeout(() => setSaid(undefined), 6000)
    return () => clearTimeout(timer)
  }, [said])
  /** Answers why it did not work, if it didn't. */
  async function act(next: PullAct, quiet = false) {
    if (running) return "Another action is running."
    setRunning(next.kind)
    setSaid(undefined)
    const result = await action.overlap((ctx: Context) =>
      api.act({ at, repo, account, act: next }, ctx)
    )
    setRunning(undefined)
    if (result.kind === "done") {
      setSaid({ text: result.value.text, bad: false })
      onDone(next)
      return
    }
    const why =
      result.kind === "failed"
        ? result.error
        : "The request was cut off. Look at GitHub before trying again."
    if (!quiet) setSaid({ text: why, bad: true })
    return why
  }
  return { running, said, act, clear: () => setSaid(undefined) }
}
export type Acts = ReturnType<typeof useGitHubActs>
