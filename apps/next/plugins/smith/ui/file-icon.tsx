import { componentOf, plugin } from "@earendil-works/pi-roam/v1/web"
import { type FileType, fileType, sprite } from "./file-types.ts"

type Props = { name: string }
// From lib/conversation-patch.mjs, wherever the host lists files.
const Token = plugin("alivault.smith").component<Props>("file-icon")

/** The drawings, once for the page. Our own package's, never a person's. */
let drawn = false
function draw() {
  if (drawn) return
  drawn = true
  const holder = document.createElement("span")
  holder.ariaHidden = "true"
  holder.dataset.smithFileIcons = ""
  Object.assign(holder.style, {
    position: "absolute",
    width: "0",
    height: "0",
    overflow: "hidden",
  })
  const parsed = new DOMParser().parseFromString(sprite(), "text/html")
  holder.append(
    ...[...parsed.body.childNodes].map((node) =>
      document.importNode(node, true)
    )
  )
  document.body.append(holder)
}
const known = new Map<string, FileType>()
function typeOf(name: string) {
  let type = known.get(name)
  if (!type) {
    if (known.size > 5000) known.clear()
    known.set(name, (type = fileType(name)))
  }
  return type
}

export function FileIcon({ name }: Props) {
  draw()
  const { symbol, box, color } = typeOf(name)
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-smith-file-icon={symbol}
      viewBox={box}
      width={16}
      height={16}
      style={{ flex: "none", ...(color ? { color } : {}) }}
    >
      <use href={`#${symbol}`} />
    </svg>
  )
}
export const fileIcon = componentOf(Token, FileIcon)
