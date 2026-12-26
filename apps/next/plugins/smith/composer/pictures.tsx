import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { Files } from "@earendil-works/pi-roam/v1/files"
import {
  componentOf,
  plugin,
  useAction,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import { type ReactNode, useEffect, useEffectEvent, useState } from "react"
import { Button } from "../ui/button.tsx"
import { CircleAlertIcon, LoaderCircleIcon, XIcon } from "../ui/icons.ts"
import { cn } from "../ui/utils.ts"

type Subject = { readonly machine: MachineId; readonly path: string }
export type Picture = {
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
export function Pictures({ workspace, pictures, remove }: Shown) {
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

/** An address for bytes. A viewer that shows them can outlive the row. */
function useAddress(bytes: Blob | undefined) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    if (!bytes) return
    const url = URL.createObjectURL(bytes)
    setSrc(url)
    return () => void setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }, [bytes])
  return src
}
/** The person's own file, before and after it is uploaded. */
function Chosen({ picture, file }: { picture: Picture; file: Blob }) {
  return <Image picture={picture} src={useAddress(file)} />
}

// What came from a machine, for rows that leave the page and come back.
const loaded = new Map<string, Blob>()
/** Shows a picture that was just uploaded without asking for it back. */
export function keepBytes({ machine, path }: Subject, file: Blob) {
  loaded.set(`${machine}:${path}`, file)
}
/** An uploaded picture's bytes; null when they can't be had. */
function useStored(
  workspace: Shown["workspace"],
  { machine, path }: Subject,
  file?: Blob
) {
  const key = `${machine}:${path}`
  const [bytes, setBytes] = useState<Blob | null | undefined>(
    () => file ?? loaded.get(key)
  )
  const hold = useHeld(Files, bytes ? undefined : { workspace, machine }, [])
  const held = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(held)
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
      if (stop.signal.aborted) return
      const found = result.kind === "done" ? result.value : null
      setBytes(found)
      if (!found) return
      loaded.set(key, found)
      if (loaded.size > 30) loaded.delete(loaded.keys().next().value!)
    })
    return () => stop.abort()
  }, [files, path, key])
  return !bytes && (hold.kind === "failed" || hold.kind === "unavailable")
    ? null
    : bytes
}
/** One of a draft from before a reload, or of a message that came back. */
function Stored({
  picture,
  subject,
  workspace,
}: {
  picture: Picture
  subject: Subject
  workspace: Shown["workspace"]
}) {
  const bytes = useStored(workspace, subject)
  return bytes ? (
    <Chosen picture={picture} file={bytes} />
  ) : (
    <Image picture={picture} missing={bytes === null} />
  )
}

type Large = {
  readonly src: string
  readonly width: number
  readonly height: number
  readonly alt: string
  readonly filename: string
  readonly file: string
}
type SentPicture = {
  readonly key: string
  readonly name: string
  readonly subject: Subject
  readonly file?: File | undefined
  readonly chip: ReactNode
}
type SentShown = {
  readonly workspace: Shown["workspace"]
  readonly pictures: readonly SentPicture[]
  readonly open: (
    pictures: readonly Large[],
    index: number,
    origin: HTMLElement
  ) => void
}
const SentToken = plugin("alivault.smith").component<SentShown>("sent-pictures")
/** Below the words of a sent message. A press shows them large. */
function Sent({ workspace, pictures, open }: SentShown) {
  function show(button: HTMLElement) {
    // All that are there now, with the sizes they turned out to have.
    const images = [
      ...button.parentElement!.querySelectorAll<HTMLImageElement>("img"),
    ].filter((image) => image.naturalWidth > 0)
    open(
      images.map((image) => ({
        src: image.src,
        width: image.naturalWidth,
        height: image.naturalHeight,
        alt: image.alt,
        filename: image.alt,
        file: image.dataset.path!,
      })),
      images.findIndex((image) => button.contains(image)),
      button
    )
  }
  return (
    <div
      data-smith-ui=""
      data-smith-sent-pictures=""
      className="flex max-w-full flex-wrap gap-3"
    >
      {pictures.map((picture) => (
        <SentOne
          key={picture.key}
          picture={picture}
          workspace={workspace}
          show={show}
        />
      ))}
    </div>
  )
}
function SentOne({
  picture: { name, subject, file, chip },
  workspace,
  show,
}: {
  picture: SentPicture
  workspace: Shown["workspace"]
  show: (button: HTMLElement) => void
}) {
  const bytes = useStored(workspace, subject, file)
  const src = useAddress(bytes ?? undefined)
  const [broken, setBroken] = useState(false)
  if (bytes === null || broken) return chip
  return (
    <button
      type="button"
      aria-label={`Open ${name}`}
      className="block h-28 max-w-full min-w-10 cursor-zoom-in overflow-hidden rounded-lg border border-white/20 bg-white/10 p-0 outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-white/70"
      onClick={(event) => show(event.currentTarget)}
    >
      {src ? (
        <img
          src={src}
          alt={name}
          data-path={subject.path}
          draggable={false}
          decoding="async"
          onError={() => setBroken(true)}
          className="block h-full max-w-full object-cover"
        />
      ) : (
        <span className="block h-full w-40" />
      )}
    </button>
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
export const pictures = [
  componentOf(Token, Pictures),
  componentOf(SentToken, Sent),
]
