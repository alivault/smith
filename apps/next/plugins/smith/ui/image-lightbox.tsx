import { Dialog } from "@base-ui/react/dialog"
import {
  CommandScopeProvider,
  useOverlayCommandScope,
} from "@earendil-works/pi-roam/v1/web/kit"
import * as React from "react"
import { Button } from "./button.tsx"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
  XIcon,
} from "./icons.ts"
import { cn } from "./utils.ts"

export type LightboxPicture = {
  src: string
  /** Its name for a screen reader, and the label beside its position. */
  caption: string
  /** The file name of a download. */
  name: string
}
type ImageLightboxProps = {
  pictures: readonly LightboxPicture[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
}

const bar = "border border-white/15 bg-black/55 text-white"
const step = cn(
  bar,
  "absolute top-1/2 z-10 -translate-y-1/2 hover:bg-black/80 hover:text-white aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-black/55 dark:hover:bg-black/80 pointer-coarse:size-10"
)

type Point = {
  x: number
  y: number
}

type Transform = {
  scale: number
  x: number
  y: number
}

type GestureState =
  | {
      type: "pan"
      pointerId: number
      startPoint: Point
      startTransform: Transform
      /** A swipe to the previous or next image: one touch, not zoomed. */
      swipe: { startTime: number } | null
    }
  | {
      type: "pinch"
      startDistance: number
      startMidpoint: Point
      startTransform: Transform
    }

const fitScale = 1
/** The distance in px, and the time in ms, of a swipe to the next image. */
const swipeMinDistance = 50
const swipeMaxTime = 800
const maxScale = 5
const zoomStep = 1.25
const controlClass =
  "inline-flex cursor-pointer appearance-none border-0 bg-transparent p-0 text-white size-10 shrink-0 items-center justify-center rounded-full hover:bg-white/15 focus-visible:outline-2 disabled:opacity-40 sm:size-9 [&_svg]:size-4"
/** A mouse that moves less than this between press and release clicks. */
const clickMaxDistance = 5
/** How far a line of the wheel (`deltaMode` 1) scrolls, in px. */
const wheelLinePx = 40
const initialTransform = { scale: 1, x: 0, y: 0 } satisfies Transform

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function getDistance(first: Point, second: Point) {
  return Math.hypot(first.x - second.x, first.y - second.y)
}

function getMidpoint(first: Point, second: Point) {
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
  }
}

/** Smith's lightbox: the whole window, with zoom, pan, swipes and a download. */
export function ImageLightbox({
  pictures,
  index,
  onIndexChange,
  onClose,
}: ImageLightboxProps) {
  const scope = useOverlayCommandScope()
  const count = pictures.length
  const picture = pictures[index]
  const imageSrc = picture?.src ?? null
  const canNavigate = count > 1
  const hasPrevious = index > 0
  const hasNext = index < count - 1
  function showPrevious() {
    if (hasPrevious) onIndexChange(index - 1)
  }
  function showNext() {
    if (hasNext) onIndexChange(index + 1)
  }

  // The dialog popup stops keydown propagation, so handle the arrow keys on
  // the popup and not on the window.
  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (base && imageSrc !== failedSrc) {
      const scale = zoomTarget(event.key)
      if (scale !== undefined) {
        event.preventDefault()
        zoomAtCenter(scale)
        return
      }
    }
    if (!canNavigate || event.shiftKey) return
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      showPrevious()
    } else if (event.key === "ArrowRight") {
      event.preventDefault()
      showNext()
    } else if (event.key === "Home") {
      event.preventDefault()
      if (index !== 0) onIndexChange(0)
    } else if (event.key === "End") {
      event.preventDefault()
      if (index !== count - 1) onIndexChange(count - 1)
    }
  }

  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const imageRef = React.useRef<HTMLImageElement | null>(null)
  const activePointersRef = React.useRef(new Map<number, Point>())
  const clickStartedOnBackdropRef = React.useRef(false)
  /** Where the last press started, and with what: a click is a press that did not move. */
  const pressRef = React.useRef<{
    point: Point
    pointerType: string
    onImage: boolean
  } | null>(null)
  const gestureRef = React.useRef<GestureState | null>(null)
  const transformRef = React.useRef<Transform>(initialTransform)
  const [transform, setTransform] = React.useState<Transform>(initialTransform)
  /** The horizontal offset of the image while a swipe moves it. */
  const [swipeX, setSwipeX] = React.useState(0)
  /** The source that failed to load: it shows the empty state. */
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null)
  /** The natural size of `imageSrc`. */
  const [baseSize, setBaseSize] = React.useState<{
    src: string
    width: number
    height: number
  } | null>(null)
  const base = imageSrc && baseSize?.src === imageSrc ? baseSize : null
  // A small SVG may already be enlarged to fit the window.
  const [actualScale, setActualScale] = React.useState(1)
  const minScale = Math.min(fitScale, actualScale)
  const verticalInset = React.useRef(0)
  React.useLayoutEffect(() => {
    const image = imageRef.current
    const container = containerRef.current
    if (!image || !container || !base) return
    const measure = () => {
      // Leave room to pan the last line of a screenshot above the toolbar.
      verticalInset.current =
        parseFloat(getComputedStyle(container).paddingBottom) || 0
      if (image.offsetWidth && image.offsetHeight) {
        setActualScale(
          Math.max(
            base.width / image.offsetWidth,
            base.height / image.offsetHeight
          )
        )
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(image)
    observer.observe(container)
    return () => observer.disconnect()
  }, [base])

  React.useEffect(() => {
    activePointersRef.current.clear()
    gestureRef.current = null
    transformRef.current = initialTransform
    setTransform(initialTransform)
    setSwipeX(0)
  }, [imageSrc, index])

  function getPointFromEvent(
    event:
      | React.MouseEvent<HTMLDivElement>
      | React.PointerEvent<HTMLDivElement>
      | WheelEvent
  ) {
    return { x: event.clientX, y: event.clientY }
  }

  function getPointRelativeToCenter(point: Point) {
    const container = containerRef.current
    if (!container) return point

    const rect = container.getBoundingClientRect()
    return {
      x: point.x - rect.left - rect.width / 2,
      y: point.y - rect.top - rect.height / 2,
    }
  }

  function scaleLimit() {
    return Math.max(maxScale, actualScale)
  }

  function zoomTarget(key: string) {
    switch (key) {
      case "+":
      case "=":
        return transformRef.current.scale * zoomStep
      case "-":
        return transformRef.current.scale / zoomStep
      case "0":
        return fitScale
      case "1":
        return actualScale
    }
  }

  function zoomAtCenter(scale: number) {
    const rect = containerRef.current?.getBoundingClientRect()
    if (rect)
      zoomAroundPoint(scale, {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      })
  }

  function clampTransform(nextTransform: Transform) {
    const nextScale = clamp(nextTransform.scale, minScale, scaleLimit())

    if (nextScale <= fitScale) return { ...initialTransform, scale: nextScale }

    const container = containerRef.current
    const image = imageRef.current

    if (!container || !image) {
      return {
        scale: nextScale,
        x: nextTransform.x,
        y: nextTransform.y,
      }
    }

    const maxX = Math.max(
      0,
      (image.offsetWidth * nextScale - container.clientWidth) / 2
    )
    const maxY = Math.max(
      0,
      (image.offsetHeight * nextScale - container.clientHeight) / 2 +
        verticalInset.current
    )

    return {
      scale: nextScale,
      x: clamp(nextTransform.x, -maxX, maxX),
      y: clamp(nextTransform.y, -maxY, maxY),
    }
  }

  function updateTransform(nextTransform: Transform) {
    const clampedTransform = clampTransform(nextTransform)
    transformRef.current = clampedTransform
    setTransform(clampedTransform)
  }

  function zoomAroundPoint(nextScale: number, screenPoint: Point) {
    const currentTransform = transformRef.current
    const relativePoint = getPointRelativeToCenter(screenPoint)
    const clampedScale = clamp(nextScale, minScale, scaleLimit())

    if (clampedScale <= fitScale) {
      updateTransform({ ...initialTransform, scale: clampedScale })
      return
    }

    const imagePoint = {
      x: (relativePoint.x - currentTransform.x) / currentTransform.scale,
      y: (relativePoint.y - currentTransform.y) / currentTransform.scale,
    }

    updateTransform({
      scale: clampedScale,
      x: relativePoint.x - imagePoint.x * clampedScale,
      y: relativePoint.y - imagePoint.y * clampedScale,
    })
  }

  function startPinchGesture() {
    const pointers = [...activePointersRef.current.values()]
    const firstPointer = pointers[0]
    const secondPointer = pointers[1]

    if (!firstPointer || !secondPointer) return

    gestureRef.current = {
      type: "pinch",
      startDistance: getDistance(firstPointer, secondPointer),
      startMidpoint: getMidpoint(firstPointer, secondPointer),
      startTransform: transformRef.current,
    }
  }

  function startPanGesture(
    pointerId: number,
    point: Point,
    swipe: { startTime: number } | null = null
  ) {
    gestureRef.current = {
      type: "pan",
      pointerId,
      startPoint: point,
      startTransform: transformRef.current,
      swipe,
    }
  }

  /** Go to the previous or next image at the end of a swipe. */
  function finishSwipe(pointerId: number, point: Point | undefined) {
    const gesture = gestureRef.current
    if (
      gesture?.type !== "pan" ||
      gesture.pointerId !== pointerId ||
      !gesture.swipe
    ) {
      return
    }
    setSwipeX(0)
    if (!point) return
    const dx = point.x - gesture.startPoint.x
    const dy = point.y - gesture.startPoint.y
    // A drag is not a click on the backdrop.
    if (Math.hypot(dx, dy) > 10) clickStartedOnBackdropRef.current = false
    if (
      Math.abs(dx) < swipeMinDistance ||
      Math.abs(dx) < Math.abs(dy) * 1.5 ||
      performance.now() - gesture.swipe.startTime > swipeMaxTime
    ) {
      return
    }
    if (dx > 0) showPrevious()
    else showNext()
  }

  function finishPointer(pointerId: number, point?: Point) {
    finishSwipe(pointerId, point)
    activePointersRef.current.delete(pointerId)

    const remainingPointers = [...activePointersRef.current.entries()]
    const remainingPointer = remainingPointers[0]

    if (activePointersRef.current.size >= 2) {
      startPinchGesture()
    } else if (remainingPointer) {
      startPanGesture(remainingPointer[0], remainingPointer[1])
    } else {
      gestureRef.current = null
    }
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    clickStartedOnBackdropRef.current = event.target === event.currentTarget
    pressRef.current = {
      point: getPointFromEvent(event),
      pointerType: event.pointerType,
      onImage: event.target === imageRef.current,
    }

    // Without an image, only a swipe to another image can start.
    if (!imageSrc && (!canNavigate || event.pointerType === "mouse")) return

    event.currentTarget.setPointerCapture(event.pointerId)

    const point = getPointFromEvent(event)
    activePointersRef.current.set(event.pointerId, point)

    if (activePointersRef.current.size >= 2) {
      setSwipeX(0)
      startPinchGesture()
    } else {
      const canSwipe =
        canNavigate &&
        event.pointerType !== "mouse" &&
        transformRef.current.scale <= fitScale
      startPanGesture(
        event.pointerId,
        point,
        canSwipe ? { startTime: performance.now() } : null
      )
    }
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!activePointersRef.current.has(event.pointerId)) return

    const point = getPointFromEvent(event)
    activePointersRef.current.set(event.pointerId, point)

    const gesture = gestureRef.current
    const pointers = [...activePointersRef.current.values()]

    if (gesture?.type === "pinch" && pointers.length >= 2) {
      const firstPointer = pointers[0]
      const secondPointer = pointers[1]

      if (!firstPointer || !secondPointer || gesture.startDistance <= 0) return

      const nextDistance = getDistance(firstPointer, secondPointer)
      const nextMidpoint = getMidpoint(firstPointer, secondPointer)
      const nextScale =
        gesture.startTransform.scale * (nextDistance / gesture.startDistance)
      const startRelativeMidpoint = getPointRelativeToCenter(
        gesture.startMidpoint
      )
      const nextRelativeMidpoint = getPointRelativeToCenter(nextMidpoint)
      const imagePoint = {
        x:
          (startRelativeMidpoint.x - gesture.startTransform.x) /
          gesture.startTransform.scale,
        y:
          (startRelativeMidpoint.y - gesture.startTransform.y) /
          gesture.startTransform.scale,
      }
      const clampedScale = clamp(nextScale, minScale, scaleLimit())

      updateTransform({
        scale: clampedScale,
        x: nextRelativeMidpoint.x - imagePoint.x * clampedScale,
        y: nextRelativeMidpoint.y - imagePoint.y * clampedScale,
      })
      return
    }

    if (gesture?.type === "pan" && gesture.pointerId === event.pointerId) {
      if (gesture.swipe) {
        // At the first or last image, the image moves less.
        const dx = point.x - gesture.startPoint.x
        const atEdge = (dx > 0 && !hasPrevious) || (dx < 0 && !hasNext)
        setSwipeX(atEdge ? dx / 4 : dx)
        return
      }
      updateTransform({
        scale: gesture.startTransform.scale,
        x: gesture.startTransform.x + point.x - gesture.startPoint.x,
        y: gesture.startTransform.y + point.y - gesture.startPoint.y,
      })
    }
  }

  /** Move a zoomed image as a page scrolls: content up for a positive delta. */
  function scrollBy(dx: number, dy: number) {
    const current = transformRef.current
    if (current.scale <= fitScale) return
    updateTransform({ ...current, x: current.x - dx, y: current.y - dy })
  }

  // Wheel and pinch zoom at the pointer. Hold Shift to read a tall image.
  const handleWheel = React.useEffectEvent((event: WheelEvent) => {
    event.preventDefault()
    const unit =
      event.deltaMode === 1
        ? wheelLinePx
        : event.deltaMode === 2
          ? (containerRef.current?.clientHeight ?? 800)
          : 1
    if (event.shiftKey && !event.ctrlKey) {
      // Some browsers report Shift + vertical wheel as horizontal only.
      if (event.deltaY === 0) scrollBy(0, event.deltaX * unit)
      else scrollBy(event.deltaX * unit, event.deltaY * unit)
      return
    }
    const scaleDelta = Math.exp(-clamp(event.deltaY * unit, -25, 25) * 0.01)
    zoomAroundPoint(
      transformRef.current.scale * scaleDelta,
      getPointFromEvent(event)
    )
  })

  React.useEffect(() => {
    const container = containerRef.current
    if (!base || !container) return
    // React's passive wheel listener cannot prevent page scroll or zoom.
    container.addEventListener("wheel", handleWheel, { passive: false })
    return () => container.removeEventListener("wheel", handleWheel)
  }, [base])

  /** A mouse click on the image: 100% at the clicked point, or fit again. */
  function toggleActualSize(event: React.MouseEvent<HTMLDivElement>) {
    if (transformRef.current.scale !== fitScale) {
      updateTransform(initialTransform)
      return
    }
    zoomAroundPoint(actualScale, getPointFromEvent(event))
  }

  function isMouseClick(event: React.MouseEvent<HTMLDivElement>) {
    const press = pressRef.current
    // The click goes to the container (it captures the pointer), so the
    // press tells whether it was on the image.
    return (
      press?.pointerType === "mouse" &&
      press.onImage &&
      getDistance(press.point, getPointFromEvent(event)) < clickMaxDistance
    )
  }

  function handleScrollKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (transformRef.current.scale <= fitScale) return false
    if (event.key === " " && event.target instanceof HTMLButtonElement)
      return false
    if (event.altKey || event.ctrlKey || event.metaKey) return false
    const page = (containerRef.current?.clientHeight ?? 800) * 0.9
    const steps: Record<string, number> = {
      ArrowDown: wheelLinePx,
      ArrowUp: -wheelLinePx,
      PageDown: page,
      PageUp: -page,
      " ": event.shiftKey ? -page : page,
    }
    const step = steps[event.key]
    if (step === undefined) return false
    event.preventDefault()
    scrollBy(0, step)
    return true
  }

  function handleDoubleClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!imageSrc) return
    // A mouse zooms with one click (see `toggleActualSize`).
    if (pressRef.current?.pointerType === "mouse") return

    if (transformRef.current.scale > fitScale) {
      updateTransform(initialTransform)
    } else {
      zoomAroundPoint(2, getPointFromEvent(event))
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop
          data-smith-ui=""
          className="fixed inset-0 z-(--semantic-number-layer-overlay) bg-black/80 duration-100 data-open:animate-in data-open:fade-in-0"
        />
        <Dialog.Popup
          ref={scope.ref}
          data-smith-ui=""
          data-smith-lightbox=""
          initialFocus={containerRef}
          className="fixed inset-0 z-(--semantic-number-layer-overlay) overflow-hidden font-sans text-sm duration-100 outline-none data-open:animate-in data-open:fade-in-0"
          onKeyDown={(event) => {
            if (!handleScrollKey(event)) handleKeyDown(event)
          }}
        >
          <CommandScopeProvider scope={scope}>
            <Dialog.Title className="sr-only">Image</Dialog.Title>
            {canNavigate || picture?.caption ? (
              <div className="absolute top-[calc(1rem+env(safe-area-inset-top))] left-4 z-10 flex max-w-[calc(100%-8rem)] min-w-0 items-center gap-1.5 rounded-md border border-white/15 bg-black/55 px-2.5 py-1 text-sm text-white sm:max-w-[calc(100%-16rem)]">
                {canNavigate ? (
                  <span className="shrink-0 tabular-nums">
                    {index + 1} / {count}
                  </span>
                ) : null}
                {canNavigate && picture?.caption ? (
                  <span aria-hidden="true" className="text-white/50">
                    ·
                  </span>
                ) : null}
                {picture?.caption ? (
                  <span className="min-w-0 truncate text-white/80">
                    {picture.caption}
                  </span>
                ) : null}
              </div>
            ) : null}

            {canNavigate ? (
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(step, "left-4")}
                  aria-label="Previous image"
                  aria-disabled={!hasPrevious}
                  onClick={showPrevious}
                >
                  <ChevronLeftIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(step, "right-4")}
                  aria-label="Next image"
                  aria-disabled={!hasNext}
                  onClick={showNext}
                >
                  <ChevronRightIcon />
                </Button>
              </>
            ) : null}

            <Button
              variant="ghost"
              size="icon"
              aria-label="Close"
              className="absolute top-[calc(1rem+env(safe-area-inset-top))] right-4 z-10 rounded-full text-white hover:bg-white/15 hover:text-white dark:hover:bg-white/15 pointer-coarse:size-10"
              onClick={onClose}
            >
              <XIcon />
            </Button>

            {base && picture && imageSrc !== failedSrc ? (
              <div
                role="group"
                aria-label="Image controls"
                className="absolute bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-1/2 z-10 flex -translate-x-1/2 items-center rounded-full border border-white/15 bg-black/75 p-1 text-sm text-white shadow-lg backdrop-blur-md"
              >
                <button
                  type="button"
                  className={controlClass}
                  title="Zoom out (-)"
                  aria-label="Zoom out"
                  disabled={transform.scale <= minScale}
                  onClick={() =>
                    zoomAtCenter(transformRef.current.scale / zoomStep)
                  }
                >
                  <MinusIcon />
                </button>
                <span
                  className="min-w-14 text-center tabular-nums"
                  aria-label="Zoom level"
                >
                  {Math.round((100 * transform.scale) / actualScale)}%
                </span>
                <button
                  type="button"
                  className={controlClass}
                  title="Zoom in (+)"
                  aria-label="Zoom in"
                  disabled={transform.scale >= scaleLimit()}
                  onClick={() =>
                    zoomAtCenter(transformRef.current.scale * zoomStep)
                  }
                >
                  <PlusIcon />
                </button>
                <button
                  type="button"
                  className={cn(
                    controlClass,
                    "w-12 text-xs font-medium sm:w-12"
                  )}
                  title="Actual size (1)"
                  aria-label="Actual size"
                  onClick={() => zoomAtCenter(actualScale)}
                >
                  1:1
                </button>
                <button
                  type="button"
                  className={controlClass}
                  title="Fit to window (0)"
                  aria-label="Fit to window"
                  onClick={() => updateTransform(initialTransform)}
                >
                  <MaximizeIcon />
                </button>
                <span className="mx-1 h-5 w-px bg-white/25" />
                <a
                  href={picture.src}
                  download={picture.name}
                  className={controlClass}
                  title="Download image"
                  aria-label="Download image"
                >
                  <DownloadIcon />
                </a>
              </div>
            ) : null}
            <div
              ref={containerRef}
              tabIndex={-1}
              className="flex h-full w-full touch-none items-center justify-center overflow-hidden px-4 py-[calc(4.25rem+env(safe-area-inset-bottom))] outline-none"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={(event) =>
                finishPointer(event.pointerId, getPointFromEvent(event))
              }
              onPointerCancel={(event) => finishPointer(event.pointerId)}
              onLostPointerCapture={(event) => finishPointer(event.pointerId)}
              onDoubleClick={handleDoubleClick}
              onClick={(event) => {
                if (imageSrc && isMouseClick(event)) {
                  toggleActualSize(event)
                }
                if (
                  clickStartedOnBackdropRef.current &&
                  event.target === event.currentTarget
                ) {
                  onClose()
                }

                clickStartedOnBackdropRef.current = false
              }}
            >
              {imageSrc && failedSrc !== imageSrc ? (
                <img
                  ref={imageRef}
                  src={imageSrc}
                  alt={picture?.caption ?? ""}
                  draggable={false}
                  onLoad={(event) => {
                    const image = event.currentTarget
                    setBaseSize({
                      src: imageSrc,
                      width: image.naturalWidth,
                      height: image.naturalHeight,
                    })
                  }}
                  onError={() => setFailedSrc(imageSrc)}
                  className={cn(
                    "block max-h-full max-w-full object-contain",
                    transform.scale > fitScale
                      ? "cursor-zoom-out active:cursor-grabbing"
                      : "cursor-zoom-in"
                  )}
                  style={{
                    transform: `translate3d(${transform.x + swipeX}px, ${transform.y}px, 0) scale(${transform.scale})`,
                  }}
                />
              ) : (
                <p className="rounded-xl bg-popover px-6 py-10 text-muted-foreground">
                  This picture can't be shown.
                </p>
              )}
            </div>
          </CommandScopeProvider>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
