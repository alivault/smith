import { componentOf, plugin } from "@earendil-works/pi-roam/v1/web"
import { CheckIcon, CopyIcon } from "../ui/icons.ts"

// lib/phone-patch.mjs has the button, below the reader's own messages.
const Token = plugin("alivault.smith").component<{
  readonly done: boolean
}>("copy-icon")
export const copyIcon = componentOf(Token, ({ done }) =>
  done ? <CheckIcon /> : <CopyIcon />
)
