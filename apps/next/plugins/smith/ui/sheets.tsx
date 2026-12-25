import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1"
import {
  Popover,
  type Popup,
  useAction,
  usePopup,
} from "@earendil-works/pi-roam/v1/web"
import {
  type ConfirmPopoverProps,
  type ConfirmSheetProps,
  type RowSheetProps,
  type SheetFrameProps,
  useDialog,
} from "@earendil-works/pi-roam/v1/web/kit"
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { Button } from "./button.tsx"
import { type Data, Surface, SurfaceClose, SurfaceTitle } from "./dialog.tsx"
import { Input } from "./input.tsx"
import { ErrorLine } from "./rows.tsx"

// Implementations of the host's sheet and confirmation tokens. The rules about
// when they close, what Back does and when an act is aborted are the host's.

/** Add, share and picker dialogs. Their owner opens and closes them. */
export function SheetFrame({ title, onClose, children }: SheetFrameProps) {
  return (
    <Surface
      phone="full"
      onClose={onClose}
      className="max-w-[min(40rem,calc(100vw-2rem))]"
      data={{ "data-sheet-frame": "smith" }}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3 pb-2">
        <SurfaceTitle>{title}</SurfaceTitle>
        <SurfaceClose onClick={onClose} />
      </header>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
        {children}
      </div>
    </Surface>
  )
}

function Small({
  onClose,
  data,
  busy,
  focus,
  children,
}: {
  onClose: () => void
  data: Data
  busy?: boolean
  focus?: RefObject<HTMLInputElement | null> | undefined
  children: (close: () => void) => ReactNode
}) {
  const { sheet, open } = useDialog(onClose)
  if (!open) return null
  const close = () => sheet.close()
  return (
    <Surface
      onClose={close}
      busy={busy ?? false}
      initialFocus={focus}
      data={data}
      className="max-w-[min(26rem,calc(100vw-2rem))]"
    >
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
        {children(close)}
      </div>
    </Surface>
  )
}

export function RowSheet({
  Icon,
  title,
  line,
  onClose,
  children,
  note,
  onRename,
  rename,
  data,
}: RowSheetProps) {
  const [editing, setEditing] = useState(rename === "only" ? title : undefined)
  const action = useAction()
  const field = useRef<HTMLInputElement>(null)
  return (
    <Small
      data={{ "data-things-row-sheet": "", ...data }}
      focus={rename === "only" ? field : undefined}
      onClose={onClose}
    >
      {(close) => {
        const ended = () =>
          rename === "only" ? close() : setEditing(undefined)
        const save = () => {
          const next = editing?.trim() ?? ""
          if (!onRename || !next || next === title) return ended()
          void action.run(async (ctx) => {
            await onRename(next, ctx)
            ended()
          })
        }
        return (
          <>
            <header className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4"
              >
                <Icon />
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                {editing === undefined ? (
                  <SurfaceTitle>{title}</SurfaceTitle>
                ) : (
                  <>
                    <SurfaceTitle className="sr-only">{title}</SurfaceTitle>
                    <Input
                      ref={field}
                      aria-label={title}
                      autoComplete="off"
                      autoFocus
                      data-things-row-rename=""
                      disabled={action.pending}
                      value={editing}
                      // Blur is the one save path. Disabling a focused field
                      // can itself blur it, so Enter only leaves the field.
                      onBlur={save}
                      onChange={(event) =>
                        setEditing(event.currentTarget.value)
                      }
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return
                        if (event.key === "Enter") event.currentTarget.blur()
                        if (event.key !== "Escape") return
                        event.stopPropagation()
                        ended()
                      }}
                    />
                  </>
                )}
                <span className="text-[0.8125rem] leading-5 [overflow-wrap:anywhere] text-muted-foreground">
                  {line}
                </span>
              </div>
              <SurfaceClose onClick={close} />
            </header>
            <ErrorLine {...(action.error ? { text: action.error } : {})} />
            <div className="flex min-w-0 flex-col empty:hidden">
              {children({ close, rename: () => setEditing(title) })}
            </div>
            {note && (
              <p className="m-0 text-[0.8125rem] leading-5 text-muted-foreground">
                {note}
              </p>
            )}
          </>
        )
      }}
    </Small>
  )
}

export function ConfirmSheet({
  title,
  text,
  act,
  danger = true,
  onConfirm,
  onClose,
  children,
  data,
}: ConfirmSheetProps) {
  const action = useAction()
  const running = useRef<AbortController | undefined>(undefined)
  // Back ends the question and aborts its act. If the act itself removed the
  // owner of this dialog, it instead runs to its end.
  const gone = useRef(false)
  useLayoutEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  return (
    <Small
      busy={action.pending}
      data={{ "data-things-confirm": "", ...data }}
      onClose={() => {
        if (!gone.current) running.current?.abort()
        onClose()
      }}
    >
      {(close) => (
        <>
          <SurfaceTitle>{title}</SurfaceTitle>
          <div className="text-sm leading-5 [overflow-wrap:anywhere] text-muted-foreground">
            {text}
          </div>
          {children}
          <ErrorLine {...(action.error ? { text: action.error } : {})} />
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button
              variant="outline"
              data-things-confirm-cancel=""
              disabled={action.pending}
              onClick={close}
              className="pointer-coarse:h-10"
            >
              Cancel
            </Button>
            <Button
              variant={danger ? "destructive" : "default"}
              data-things-confirm-go=""
              disabled={action.pending}
              className="pointer-coarse:h-10"
              onClick={() => {
                const abort = new AbortController()
                running.current = abort
                void action.run(async (ctx) => {
                  await onConfirm(withAbortSignal(abort.signal, ctx))
                  close()
                })
              }}
            >
              {act}
            </Button>
          </div>
        </>
      )}
    </Small>
  )
}

/** A question beside the button that asked it. Mirrors the host's focus rules. */
export function ConfirmPopover({
  trigger,
  title,
  text,
  act,
  onConfirm,
  data,
}: ConfirmPopoverProps) {
  const popup = usePopup()
  const running = useRef<AbortController | undefined>(undefined)
  const anchor = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  const frame = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [opening, setOpening] = useState(0)
  const { open, onOpenChange } = popup
  const asked = useMemo<Popup>(
    () => ({
      ...popup,
      onOpenChange: (next: boolean) => {
        if (next || !running.current) onOpenChange(next)
      },
    }),
    [popup, onOpenChange]
  )
  useEffect(() => {
    if (!open) running.current?.abort()
  }, [open])
  return (
    <Popover.Root modal="trap-focus" popup={asked}>
      <Popover.Trigger
        onClick={() => setOpening((count) => count + 1)}
        onFocus={(event) => {
          if (returning.current) event.preventBaseUIHandler()
          returning.current = false
        }}
        ref={anchor}
        render={trigger}
      />
      <Popover.Portal>
        <Popover.Positioner side="inline-start" sideOffset={4}>
          <Popover.Popup
            ref={frame}
            key={opening}
            data-smith-ui=""
            data-things-confirm-popover=""
            initialFocus={cancel}
            finalFocus={() => {
              const target = anchor.current
              if (!target?.isConnected) return false
              const { activeElement, body } = target.ownerDocument
              if (
                activeElement &&
                activeElement !== body &&
                !frame.current?.contains(activeElement)
              )
                return false
              // Returning focus must not reopen the trigger's tooltip.
              queueMicrotask(() => {
                returning.current = true
                queueMicrotask(() => {
                  returning.current = false
                })
              })
              return target
            }}
            className="flex max-w-[min(20rem,calc(100vw-1.5rem))] flex-col gap-2 rounded-lg border-0 bg-popover p-3 font-sans text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10"
            {...data}
          >
            <Popover.Title className="m-0 text-sm font-medium">
              {title}
            </Popover.Title>
            <Popover.Description className="m-0 text-[0.8125rem] leading-5 text-muted-foreground">
              {text}
            </Popover.Description>
            <Question
              act={act}
              cancel={cancel}
              running={running}
              onConfirm={onConfirm}
              close={() => onOpenChange(false)}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
function Question({
  act,
  cancel,
  running,
  onConfirm,
  close,
}: {
  act: string
  cancel: RefObject<HTMLButtonElement | null>
  running: RefObject<AbortController | undefined>
  onConfirm: (ctx: Context) => Promise<void>
  close: () => void
}) {
  const action = useAction()
  return (
    <>
      <ErrorLine {...(action.error ? { text: action.error } : {})} />
      <div className="flex justify-end gap-2">
        <Button
          ref={cancel}
          size="sm"
          variant="outline"
          data-things-confirm-cancel=""
          disabled={action.pending}
          onClick={close}
          className="pointer-coarse:h-10"
        >
          Cancel
        </Button>
        <Button
          size="sm"
          variant="destructive"
          data-things-confirm-go=""
          disabled={action.pending}
          className="pointer-coarse:h-10"
          onClick={() => {
            if (running.current) return
            const abort = new AbortController()
            running.current = abort
            void action.run(async (ctx) => {
              try {
                await onConfirm(withAbortSignal(abort.signal, ctx))
              } finally {
                running.current = undefined
              }
              close()
            })
          }}
        >
          {act}
        </Button>
      </div>
    </>
  )
}
