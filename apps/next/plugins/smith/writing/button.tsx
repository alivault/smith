import type { Context, Reference, SessionId } from "@earendil-works/pi-roam/v1"
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { Button } from "../ui/button.tsx"
import { LoaderCircleIcon, SparklesIcon } from "../ui/icons.ts"
import { Writer } from "./contract.ts"

type Api = Pick<Reference<typeof Writer>, "commit" | "pull">
/** Has the agent's model draft what the person would otherwise type. */
export function WriteButton<T>({
  session,
  write,
  onText,
  onError,
  disabled,
}: {
  session: SessionId
  write: (api: Api, ctx: Context) => Promise<T>
  onText: (text: T) => void
  onError: (why: string | undefined) => void
  /** There is text already, which this never replaces. */
  disabled: boolean
}) {
  const hold = useHeld(Writer, { session }, [])
  const action = useAction()
  if (hold.kind !== "ready") return null
  return (
    <Button
      variant="ghost"
      size="xs"
      className="gap-1.5 text-muted-foreground pointer-coarse:h-9"
      disabled={disabled || action.pending}
      title={
        disabled
          ? "Clear the text to have it written for you"
          : "Written by this agent's model from the changes"
      }
      onClick={async () => {
        onError(undefined)
        const result = await action.run((ctx) => write(hold.held.plain, ctx))
        if (result.kind === "done") onText(result.value)
        if (result.kind === "failed") onError(result.error)
      }}
    >
      {action.pending ? (
        <LoaderCircleIcon className="motion-safe:animate-spin" />
      ) : (
        <SparklesIcon />
      )}
      {action.pending ? "Writing…" : "Write for me"}
    </Button>
  )
}
