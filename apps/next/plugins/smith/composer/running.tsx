import { componentOf, plugin } from "@earendil-works/pi-roam/v1/web"
import type { ComponentProps, ReactNode } from "react"
import { Button } from "../ui/button.tsx"
import { ListEndIcon, ListStartIcon } from "../ui/icons.ts"
import { TitleTooltip, TooltipProvider } from "../ui/tooltip.tsx"

type Shown = {
  /** Nothing is written, or a send is not possible now. */
  readonly disabled: boolean
  /** Sends what is written. None in chat mode, where Roam's Send stays. */
  readonly sendAs?: ((whenBusy: "steer" | "followUp") => void) | undefined
  readonly stop: () => void
  /** The keys in effect, which a person can change. */
  readonly keys: Record<"steer" | "followUp" | "stop", string | null>
}
// lib/conversation-patch.mjs draws it in place of Send while the agent works.
const Token = plugin("alivault.smith").component<Shown>("running")
const touch = () => matchMedia("(pointer: coarse)").matches

function Running({ disabled, sendAs, stop, keys }: Shown) {
  function send(whenBusy: "steer" | "followUp") {
    sendAs?.(whenBusy)
    // As Roam's Send: the keyboard of a phone goes once it is sent.
    const at = document.activeElement
    if (touch() && at instanceof HTMLElement) at.blur()
  }
  return (
    <TooltipProvider delay={350}>
      <div
        data-smith-ui=""
        data-smith-running=""
        className="flex flex-none items-center gap-2"
      >
        {sendAs && (
          <>
            <Action
              title="Follow-up"
              kbd={keys.followUp}
              disabled={disabled}
              onClick={() => send("followUp")}
            >
              <ListEndIcon />
            </Action>
            <Action
              title="Steer"
              kbd={keys.steer}
              disabled={disabled}
              onClick={() => send("steer")}
            >
              <ListStartIcon />
            </Action>
          </>
        )}
        <Action
          title="Stop"
          kbd={keys.stop}
          variant="destructive"
          className="bg-destructive text-white hover:bg-destructive/90 dark:bg-destructive dark:hover:bg-destructive/90"
          data-composer-stop=""
          onClick={stop}
        />
      </div>
    </TooltipProvider>
  )
}
function Action({
  title,
  kbd,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "title"> & {
  title: string
  kbd: string | null
  children?: ReactNode
}) {
  return (
    <TitleTooltip title={title} kbd={kbd?.replace("↩", " Enter")}>
      <Button
        variant="outline"
        size="icon"
        type="button"
        data-smith-run-action=""
        aria-label={title}
        // The focus stays in the text, and with it a phone's keyboard.
        onMouseDown={(event) => event.preventDefault()}
        {...props}
      >
        {children}
      </Button>
    </TitleTooltip>
  )
}
export const running = componentOf(Token, Running)
