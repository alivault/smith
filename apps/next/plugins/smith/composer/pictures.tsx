import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { Files } from "@earendil-works/pi-roam/v1/files"
import {
  componentOf,
  plugin,
  useAction,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import { useEffect, useEffectEvent, useState } from "react"
import { Button } from "../ui/button.tsx"
import { CircleAlertIcon, LoaderCircleIcon, XIcon } from "../ui/icons.ts"
import { cn } from "../ui/utils.ts"

type Subject = { readonly machine: MachineId; readonly path: string }
type Picture = {
  readonly id: string
  readonly key: string
  readonly name: string
  readonly file?: File | undefined
  readonly subject?: Subject | undefined
  readonly state?: "pending" | "uploading" | "failed" | "landed" | undefined
}
type Shown = {
  readonly workspace: WorkspaceId | SessionId
  readonly pictures: readonly Picture[]
  readonly remove: (id: string) => void
}
// lib/pictures-patch.mjs draws it above the text of the message box.
const Token = plugin("alivault.smith").component<Shown>("pictures")

/** One line that scrolls sideways: many pictures don't push the text down. */
function Pictures({ workspace, pictures, remove }: Shown) {
  return (
    <div
      data-smith-ui=""
      data-smith-pictures=""
      role="list"
      aria-label="Attached images"
      className="flex max-w-full min-w-0 gap-3 overflow-x-auto overscroll-x-contain px-1 pt-1"
    >
      {pictures.map((picture) => (
        <div
          key={picture.key}
          role="listitem"
          data-smith-picture={picture.state ?? ""}
          title={
            picture.state === "failed"
              ? `${picture.name} was not uploaded`
              : picture.name
          }
          className="relative shrink-0"
        >
          {picture.file ? (
            <Chosen picture={picture} file={picture.file} />
          ) : picture.subject ? (
            <Stored
              picture={picture}
              subject={picture.subject}
              workspace={workspace}
            />
          ) : (
            <Image picture={picture} />
          )}
          <Button
            variant="ghost"
            size="icon"
            type="button"
            className="absolute top-1 right-1 size-7 rounded-full bg-background/90 shadow-sm after:absolute after:-inset-1 hover:bg-background dark:hover:bg-background"
            aria-label={`Remove ${picture.name}`}
            // The focus stays in the text, and with it a phone's keyboard.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => remove(picture.id)}
          >
            <XIcon className="size-3" />
          </Button>
        </div>
      ))}
    </div>
  )
}

/** The person's own file, before and after it is uploaded. */
function Chosen({ picture, file }: { picture: Picture; file: Blob }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <Image picture={picture} src={src} />
}

/** One of a draft from before a reload, or of a message that came back. */
function Stored({
  picture,
  subject: { machine, path },
  workspace,
}: {
  picture: Picture
  subject: Subject
  workspace: Shown["workspace"]
}) {
  const hold = useHeld(Files, { workspace, machine }, [])
  const held = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(held)
  const [bytes, setBytes] = useState<Blob | null>()
  const ask = useEffectEvent(overlap)
  const files = held?.plain
  useEffect(() => {
    if (!files) return
    const stop = new AbortController()
    void ask(async (ctx) => {
      const { url } = await files.download({ path, lasts: "once" }, ctx)
      const answer = await fetch(url, { signal: stop.signal })
      return answer.ok ? await answer.blob() : null
    }).then((result) => {
      if (!stop.signal.aborted)
        setBytes(result.kind === "done" ? result.value : null)
    })
    return () => stop.abort()
  }, [files, path])
  const refused = hold.kind === "failed" || hold.kind === "unavailable"
  return bytes ? (
    <Chosen picture={picture} file={bytes} />
  ) : (
    <Image picture={picture} missing={refused || bytes === null} />
  )
}

function Image({
  picture: { name, state },
  src,
  missing = false,
}: {
  picture: Picture
  src?: string | undefined
  missing?: boolean
}) {
  const [broken, setBroken] = useState(false)
  const failed = state === "failed"
  return (
    <>
      {src && !broken ? (
        <img
          src={src}
          alt={name}
          draggable={false}
          onError={() => setBroken(true)}
          className={cn(
            "block h-20 max-w-60 min-w-10 rounded-lg border border-border object-cover",
            failed && "border-destructive opacity-60"
          )}
        />
      ) : (
        <span
          className={cn(
            "flex h-20 w-30 items-end rounded-lg border border-border bg-muted p-2 text-xs text-muted-foreground",
            failed && "border-destructive"
          )}
        >
          {(broken || missing || failed) && (
            <span className="truncate">{name}</span>
          )}
        </span>
      )}
      {state === "uploading" && (
        <span
          role="status"
          aria-label={`Uploading ${name}`}
          data-smith-uploading=""
          className="absolute bottom-1 left-1 flex size-6 items-center justify-center rounded-full bg-background/90 text-primary"
        >
          <LoaderCircleIcon className="size-3.5 motion-safe:animate-spin" />
        </span>
      )}
      {failed && (
        <span className="absolute bottom-1 left-1 flex size-6 items-center justify-center rounded-full bg-background/90 text-destructive">
          <CircleAlertIcon className="size-3.5" />
        </span>
      )}
    </>
  )
}
export const pictures = componentOf(Token, Pictures)
