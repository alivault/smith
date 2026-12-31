"use client"

import * as React from "react"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
  XIcon,
} from "lucide-react"

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  createTooltipGroup,
  GroupTooltip,
  TitleTooltip,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export type LightboxImage = {
  key: string
  src: string | null
  fullSrc: string | null
  alt: string
}

type ImageLightboxProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  imageSrc: string | null
  fullImageSrc?: string | null
  imageAlt: string
  downloadName?: string
  title: string
  description?: string
  emptyState?: React.ReactNode
  className?: string
  imageClassName?: string
  index?: number
  count?: number
  onIndexChange?: (index: number) => void
  imageAt?: (index: number) => LightboxImage | null
  caption?: React.ReactNode
  actions?: React.ReactNode
  onEnter?: () => void
}

type Point = {
  x: number
  y: number
}

type Size = {
  width: number
  height: number
}

type Transform = {
  scale: number
  x: number
  y: number
}

type Swipe = {
  axis: "x" | "y" | null
  startOffset: number
  samples: Array<{ time: number; x: number }>
}

type GestureState =
  | {
      type: "pan"
      pointerId: number
      startPoint: Point
      startTransform: Transform
      swipe: Swipe | null
    }
  | {
      type: "pinch"
      startDistance: number
      startMidpoint: Point
      startTransform: Transform
    }

const fitScale = 1
const swipeSlop = 6
const flickSpeed = 0.25
const swipeSampleTime = 100
const slideGap = 16
const settleEasing = "cubic-bezier(0.22, 1, 0.36, 1)"
const settleStartSpeed = 1 / 0.22
const maxScale = 5
const zoomStep = 1.25
const controlClass =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-white/15 focus-visible:outline-2 aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent sm:size-9 [&_svg]:size-4"
const controlTooltips = createTooltipGroup()
const clickMaxDistance = 5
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

export function swipeSpeed(samples: Swipe["samples"], now: number) {
  const recent = samples.filter(({ time }) => now - time <= swipeSampleTime)
  const first = recent[0]
  const last = recent.at(-1)
  if (!first || !last || last.time <= first.time) return 0
  return (last.x - first.x) / (last.time - first.time)
}

export function swipeTarget(offset: number, speed: number, width: number) {
  if (Math.abs(speed) >= flickSpeed)
    return Math.sign(speed) === Math.sign(offset) ? -Math.sign(offset) : 0
  return Math.abs(offset) > width / 2 ? -Math.sign(offset) : 0
}

function LightboxSlide({
  image,
  offset,
  size,
  failed,
  loadFull,
  transform,
  imageRef,
  imageClassName,
  emptyState,
  onSize,
  onFail,
}: {
  image: LightboxImage
  offset: number
  size: Size | undefined
  failed: ReadonlySet<string>
  loadFull: boolean
  transform: Transform
  imageRef: React.Ref<HTMLImageElement> | undefined
  imageClassName: string | undefined
  emptyState: React.ReactNode
  onSize: (src: string, size: Size) => void
  onFail: (src: string) => void
}) {
  const { src, fullSrc, alt } = image
  const [loadedFullSrc, setLoadedFullSrc] = React.useState<string | null>(null)
  const reportFailure = React.useEffectEvent(onFail)
  React.useEffect(() => {
    if (!loadFull || !fullSrc) return
    let cancelled = false
    const full = new Image()
    full.decoding = "async"
    full.src = fullSrc
    full
      .decode()
      .then(() => {
        if (!cancelled) setLoadedFullSrc(fullSrc)
      })
      .catch(() => {
        if (!cancelled) reportFailure(fullSrc)
      })
    return () => {
      cancelled = true
    }
  }, [fullSrc, loadFull])

  const showFull = Boolean(
    fullSrc && size && loadedFullSrc === fullSrc && !failed.has(fullSrc)
  )
  const shownSrc = showFull ? fullSrc : src
  const shows = offset === 0
  return (
    <div
      data-lightbox-slide={offset}
      aria-hidden={shows ? undefined : true}
      className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 py-[calc(4.25rem+env(safe-area-inset-bottom))] will-change-transform motion-reduce:transition-none!"
      style={{
        transform: `translate3d(calc(${offset} * (100% + ${slideGap}px) + var(--swipe-offset, 0px)), 0, 0)`,
        transition: `transform var(--swipe-duration, 0ms) ${settleEasing}`,
      }}
    >
      {shownSrc && !failed.has(shownSrc) ? (
        <>
          {size ? null : (
            <div className="absolute animate-in delay-300 duration-200 fade-in-0 fill-mode-both">
              <Spinner size="md" className="text-white/70" />
            </div>
          )}
          <img
            ref={imageRef}
            src={shownSrc}
            alt={shows ? alt : ""}
            draggable={false}
            decoding="sync"
            onLoad={(event) => {
              const element = event.currentTarget
              if (!src || element.getAttribute("src") !== src) return
              void element.decode?.().catch(() => {})
              onSize(src, {
                width: element.naturalWidth,
                height: element.naturalHeight,
              })
            }}
            onError={() => onFail(shownSrc)}
            className={cn(
              "pointer-events-auto block max-h-full max-w-full object-contain",
              transform.scale > fitScale
                ? "cursor-zoom-out active:cursor-grabbing"
                : "cursor-zoom-in",
              imageClassName
            )}
            style={{
              transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
              ...(showFull && size
                ? {
                    maxWidth: `min(100%, ${size.width}px)`,
                    maxHeight: `min(100%, ${size.height}px)`,
                  }
                : {}),
            }}
          />
        </>
      ) : (
        <div className="pointer-events-auto rounded-3xl border border-dashed border-border/70 bg-background/95 px-6 py-10 text-sm text-muted-foreground">
          {emptyState || "Unable to load the image preview."}
        </div>
      )}
    </div>
  )
}

export function ImageLightbox({
  open,
  onOpenChange,
  imageSrc,
  fullImageSrc = null,
  imageAlt,
  downloadName,
  title,
  description,
  emptyState,
  className,
  imageClassName,
  index = 0,
  count = 1,
  onIndexChange,
  imageAt,
  caption,
  actions,
  onEnter,
}: ImageLightboxProps) {
  const canNavigate = Boolean(onIndexChange) && count > 1
  const hasPrevious = index > 0
  const hasNext = index < count - 1
  function showPrevious() {
    if (hasPrevious) goTo(index - 1)
  }
  function showNext() {
    if (hasNext) goTo(index + 1)
  }
  function goTo(next: number) {
    stopSwipe()
    onIndexChange?.(next)
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (
      event.key === "Enter" &&
      onEnter &&
      !event.repeat &&
      event.target === event.currentTarget
    ) {
      event.preventDefault()
      onEnter()
      return
    }
    if (base) {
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
      if (index !== 0) goTo(0)
    } else if (event.key === "End") {
      event.preventDefault()
      if (index !== count - 1) goTo(count - 1)
    }
  }

  const popupRef = React.useRef<HTMLDivElement | null>(null)
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const imageRef = React.useRef<HTMLImageElement | null>(null)
  const activePointersRef = React.useRef(new Map<number, Point>())
  const clickStartedOnBackdropRef = React.useRef(false)
  const pressRef = React.useRef<{
    point: Point
    pointerType: string
    onImage: boolean
  } | null>(null)
  const gestureRef = React.useRef<GestureState | null>(null)
  const transformRef = React.useRef<Transform>(initialTransform)
  const [transform, setTransform] = React.useState<Transform>(initialTransform)
  const [leavingIndex, setLeavingIndex] = React.useState<number | null>(null)
  const settleRef = React.useRef(0)
  const [sizes, setSizes] = React.useState<ReadonlyMap<string, Size>>(new Map())
  const [failed, setFailed] = React.useState<ReadonlySet<string>>(new Set())

  const current: LightboxImage = {
    key: imageAt?.(index)?.key ?? "image",
    src: imageSrc,
    fullSrc: fullImageSrc,
    alt: imageAlt,
  }
  const slides = [
    ...new Set([index - 1, index, index + 1, leavingIndex ?? index]),
  ].flatMap((position) => {
    const image =
      position === index
        ? current
        : position >= 0 && position < count && imageAt?.(position)
    return image ? [{ image, offset: position - index }] : []
  })
  const base =
    imageSrc && !failed.has(imageSrc) ? sizes.get(imageSrc) : undefined
  const downloadSrc =
    fullImageSrc && !failed.has(fullImageSrc) ? fullImageSrc : imageSrc
  const [actualScale, setActualScale] = React.useState(1)
  const minScale = Math.min(fitScale, actualScale)
  const verticalInset = React.useRef(0)
  React.useLayoutEffect(() => {
    const image = imageRef.current
    const container = containerRef.current
    if (!open || !image || !container || !base) return
    const measure = () => {
      verticalInset.current =
        parseFloat(getComputedStyle(image.parentElement!).paddingBottom) || 0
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
  }, [open, base, current.key])

  React.useLayoutEffect(() => {
    activePointersRef.current.clear()
    gestureRef.current = null
    transformRef.current = initialTransform
    setTransform(initialTransform)
  }, [imageSrc, index, open])

  function moveSwipe(offset: number, duration = 0) {
    const style = containerRef.current?.style
    style?.setProperty("--swipe-duration", `${Math.round(duration)}ms`)
    style?.setProperty("--swipe-offset", `${offset}px`)
  }

  function stopSwipe() {
    settleRef.current += 1
    moveSwipe(0)
    setLeavingIndex(null)
  }

  function swipeOffset() {
    const slide = containerRef.current?.querySelector(
      '[data-lightbox-slide="0"]'
    )
    if (!slide) return 0
    return new DOMMatrixReadOnly(getComputedStyle(slide).transform).m41
  }

  function settleSwipe(offset: number, speed = 0, target = 0) {
    const container = containerRef.current
    if (!container) return
    const settle = ++settleRef.current
    const distance = Math.abs(
      offset + target * (container.clientWidth + slideGap)
    )
    if (target !== 0) {
      setLeavingIndex(index)
      onIndexChange?.(index + target)
    }
    moveSwipe(
      0,
      clamp((settleStartSpeed * distance) / Math.abs(speed || 1), 220, 420)
    )
    window.requestAnimationFrame(() => {
      const movements = container
        .getAnimations({ subtree: true })
        .filter(
          (animation) =>
            animation instanceof CSSTransition &&
            animation.transitionProperty === "transform"
        )
      void Promise.allSettled(
        movements.map((animation) => animation.finished)
      ).then(() => {
        if (settle === settleRef.current) stopSwipe()
      })
    })
  }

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
    swipe: Swipe | null = null
  ) {
    gestureRef.current = {
      type: "pan",
      pointerId,
      startPoint: point,
      startTransform: transformRef.current,
      swipe,
    }
  }

  function finishSwipe(pointerId: number, point: Point | undefined) {
    const gesture = gestureRef.current
    if (
      gesture?.type !== "pan" ||
      gesture.pointerId !== pointerId ||
      !gesture.swipe
    ) {
      return
    }
    const { axis, startOffset, samples } = gesture.swipe
    if (axis) clickStartedOnBackdropRef.current = false
    if (axis !== "x") {
      if (startOffset !== 0) settleSwipe(startOffset)
      return
    }
    const offset = swipeOffset()
    const speed = point ? swipeSpeed(samples, performance.now()) : 0
    const target = point
      ? swipeTarget(offset, speed, containerRef.current?.clientWidth ?? 0)
      : 0
    const exists = target < 0 ? hasPrevious : hasNext
    settleSwipe(offset, speed, exists ? target : 0)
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

    if (!imageSrc && (!canNavigate || event.pointerType === "mouse")) return

    event.currentTarget.setPointerCapture(event.pointerId)

    const point = getPointFromEvent(event)
    activePointersRef.current.set(event.pointerId, point)

    if (activePointersRef.current.size >= 2) {
      const offset = swipeOffset()
      if (offset !== 0) settleSwipe(offset)
      startPinchGesture()
    } else {
      const canSwipe =
        canNavigate &&
        event.pointerType !== "mouse" &&
        transformRef.current.scale <= fitScale
      let swipe: Swipe | null = null
      if (canSwipe) {
        const startOffset = swipeOffset()
        if (startOffset !== 0) {
          settleRef.current += 1
          moveSwipe(startOffset)
        }
        swipe = { axis: null, startOffset, samples: [] }
      }
      startPanGesture(event.pointerId, point, swipe)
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
        const { swipe } = gesture
        if (!swipe.axis) {
          const dx = Math.abs(point.x - gesture.startPoint.x)
          const dy = Math.abs(point.y - gesture.startPoint.y)
          if (Math.hypot(dx, dy) < swipeSlop) return
          swipe.axis = dx > dy ? "x" : "y"
          gesture.startPoint = point
        }
        if (swipe.axis === "y") return
        const time = performance.now()
        swipe.samples = [
          ...swipe.samples.filter(
            (sample) => time - sample.time <= swipeSampleTime
          ),
          { time, x: point.x },
        ]
        const dx = swipe.startOffset + point.x - gesture.startPoint.x
        const atEdge = (dx > 0 && !hasPrevious) || (dx < 0 && !hasNext)
        moveSwipe(atEdge ? dx / 4 : dx)
        return
      }
      updateTransform({
        scale: gesture.startTransform.scale,
        x: gesture.startTransform.x + point.x - gesture.startPoint.x,
        y: gesture.startTransform.y + point.y - gesture.startPoint.y,
      })
    }
  }

  function scrollBy(dx: number, dy: number) {
    const current = transformRef.current
    if (current.scale <= fitScale) return
    updateTransform({ ...current, x: current.x - dx, y: current.y - dy })
  }

  const handleWheel = React.useEffectEvent((event: WheelEvent) => {
    event.preventDefault()
    const unit =
      event.deltaMode === 1
        ? wheelLinePx
        : event.deltaMode === 2
          ? (containerRef.current?.clientHeight ?? 800)
          : 1
    if (event.shiftKey && !event.ctrlKey) {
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
    if (!open || !base || !container) return
    container.addEventListener("wheel", handleWheel, { passive: false })
    return () => container.removeEventListener("wheel", handleWheel)
  }, [open, base])

  function toggleActualSize(event: React.MouseEvent<HTMLDivElement>) {
    if (transformRef.current.scale !== fitScale) {
      updateTransform(initialTransform)
      return
    }
    zoomAroundPoint(actualScale, getPointFromEvent(event))
  }

  function isMouseClick(event: React.MouseEvent<HTMLDivElement>) {
    const press = pressRef.current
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
    if (pressRef.current?.pointerType === "mouse") return

    if (transformRef.current.scale > fitScale) {
      updateTransform(initialTransform)
    } else {
      zoomAroundPoint(2, getPointFromEvent(event))
    }
  }

  return (
    <Dialog drawer={false} open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={popupRef}
        showCloseButton={false}
        initialFocus={popupRef}
        onKeyDown={(event) => {
          if (!handleScrollKey(event)) handleKeyDown(event)
        }}
        className={cn(
          "top-0 left-0 h-dvh max-h-dvh w-dvw max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none bg-transparent p-0 shadow-none ring-0 sm:max-h-dvh sm:max-w-none dark:ring-0",
          className
        )}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {description ? (
          <DialogDescription className="sr-only">
            {description}
          </DialogDescription>
        ) : null}

        {canNavigate || caption ? (
          <div className="absolute top-[calc(1rem+env(safe-area-inset-top))] left-4 z-10 flex max-w-[calc(100%-8rem)] min-w-0 items-center gap-1.5 rounded-md border border-white/15 bg-black/55 px-2.5 py-1 text-sm text-white sm:max-w-[calc(100%-16rem)]">
            {canNavigate ? (
              <span className="shrink-0 tabular-nums">
                {index + 1} / {count}
              </span>
            ) : null}
            {canNavigate && caption ? (
              <span aria-hidden="true" className="text-white/50">
                ·
              </span>
            ) : null}
            {caption ? (
              <span className="min-w-0 truncate text-white/80">{caption}</span>
            ) : null}
          </div>
        ) : null}

        {canNavigate ? (
          <>
            <TitleTooltip title="Previous image" kbd="←" side="right">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Previous image"
                className="absolute top-1/2 left-4 z-10 -translate-y-1/2 border border-white/15 bg-black/55 text-white hover:bg-black/80 hover:text-white aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-black/55"
                aria-disabled={!hasPrevious}
                onClick={showPrevious}
              >
                <ChevronLeftIcon />
              </Button>
            </TitleTooltip>
            <TitleTooltip title="Next image" kbd="→" side="left">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Next image"
                className="absolute top-1/2 right-4 z-10 -translate-y-1/2 border border-white/15 bg-black/55 text-white hover:bg-black/80 hover:text-white aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-black/55"
                aria-disabled={!hasNext}
                onClick={showNext}
              >
                <ChevronRightIcon />
              </Button>
            </TitleTooltip>
          </>
        ) : null}

        <div className="absolute top-[calc(1rem+env(safe-area-inset-top))] right-4 z-10 flex items-center gap-2">
          {actions}
          <TitleTooltip title="Close" kbd="Esc" side="bottom">
            <DialogClose
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="rounded-full text-white hover:bg-white/15 hover:text-white"
                />
              }
            >
              <XIcon />
              <span className="sr-only">Close</span>
            </DialogClose>
          </TitleTooltip>
        </div>

        {base && downloadSrc ? (
          <div
            role="group"
            aria-label="Image controls"
            className="absolute bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-1/2 z-10 flex -translate-x-1/2 items-center rounded-full border border-white/15 bg-black/75 p-1 text-sm text-white shadow-lg backdrop-blur-md"
          >
            <TitleTooltip group={controlTooltips} title="Zoom out" kbd="-">
              <button
                type="button"
                className={controlClass}
                aria-label="Zoom out"
                aria-disabled={transform.scale <= minScale}
                onClick={() =>
                  zoomAtCenter(transformRef.current.scale / zoomStep)
                }
              >
                <MinusIcon />
              </button>
            </TitleTooltip>
            <span
              className="min-w-14 text-center tabular-nums"
              aria-label="Zoom level"
            >
              {Math.round((100 * transform.scale) / actualScale)}%
            </span>
            <TitleTooltip group={controlTooltips} title="Zoom in" kbd="+">
              <button
                type="button"
                className={controlClass}
                aria-label="Zoom in"
                aria-disabled={transform.scale >= scaleLimit()}
                onClick={() =>
                  zoomAtCenter(transformRef.current.scale * zoomStep)
                }
              >
                <PlusIcon />
              </button>
            </TitleTooltip>
            <TitleTooltip group={controlTooltips} title="Actual size" kbd="1">
              <button
                type="button"
                className={cn(controlClass, "w-12 text-xs font-medium sm:w-12")}
                aria-label="Actual size"
                onClick={() => zoomAtCenter(actualScale)}
              >
                1:1
              </button>
            </TitleTooltip>
            <TitleTooltip group={controlTooltips} title="Fit to window" kbd="0">
              <button
                type="button"
                className={controlClass}
                aria-label="Fit to window"
                onClick={() => updateTransform(initialTransform)}
              >
                <MaximizeIcon />
              </button>
            </TitleTooltip>
            <span className="mx-1 h-5 w-(--line-width) bg-white/25" />
            <TitleTooltip group={controlTooltips} title="Download image">
              <a
                href={downloadSrc}
                download={downloadName ?? `smith-image-${index + 1}`}
                className={controlClass}
                aria-label="Download image"
              >
                <DownloadIcon />
              </a>
            </TitleTooltip>
            <GroupTooltip group={controlTooltips} side="top" />
          </div>
        ) : null}
        <div
          ref={containerRef}
          className="relative h-full w-full touch-none overflow-hidden"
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
              onOpenChange(false)
            }

            clickStartedOnBackdropRef.current = false
          }}
        >
          {slides.map(({ image, offset }) => (
            <LightboxSlide
              key={image.key}
              image={image}
              offset={offset}
              size={image.src ? sizes.get(image.src) : undefined}
              failed={failed}
              loadFull={open && offset === 0 && leavingIndex === null}
              transform={offset === 0 ? transform : initialTransform}
              imageRef={offset === 0 ? imageRef : undefined}
              imageClassName={imageClassName}
              emptyState={emptyState}
              onSize={(src, size) =>
                setSizes((known) => new Map(known).set(src, size))
              }
              onFail={(src) => setFailed((known) => new Set(known).add(src))}
            />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
