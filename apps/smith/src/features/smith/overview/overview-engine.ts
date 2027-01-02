import {
  boxAround,
  curvePoint,
  curveStart,
  easeInOut,
  easeOut,
  fitBox,
  fitCamera,
  zoomAt,
  type Camera,
  type Curve,
  type Insets,
  type Point,
} from "@/features/smith/overview/overview-camera"
import type { OverviewStatus } from "@/features/smith/overview/overview-forest"
import type {
  OverviewBounds,
  OverviewPlace,
  OverviewScene,
} from "@/features/smith/overview/overview-layout"

const MOVE_MS = 620
const APPEAR_MS = 760
const LEAVE_MS = 520
const CAMERA_MS = 620
const MESSAGE_MS = 2600
const MESSAGE_STAGGER_MS = 420
const MESSAGE_PATIENCE_MS = 4000
const MAX_MESSAGES = 24
const RIPPLE_MS = 1100
const FLOW_MS = 3200
const PULSE_MS = 2600
const AMBIENT_FRAME_MS = 30
const LINE_SHARE = 0.55
const FAR_ZOOM = 0.5
const GRID = 40
const INERTIA_MS = 320
const DRAG_SLOP = 4
const CARD_MARGIN = 12
const CLOSED_CARD_MS = 200
const CARD_BOTTOM_MARGIN = 64

export type ShownPlace = OverviewPlace & { isLeaving: boolean }

export type OverviewView = {
  places: ReadonlyArray<ShownPlace>
  zoom: number
  isFar: boolean
  isFitted: boolean
}

type Tween = { from: number; to: number; start: number; duration: number }

type Item = {
  place: OverviewPlace
  from: Point
  to: Point
  movedAt: number
  position: Point
  appear: Tween
  shown: number
  ripple?: { start: number; color: ColorName }
  element?: HTMLElement
  isLeaving: boolean
}

type HeldCard = { element: HTMLElement; at: Point; isPinned: boolean }

type Message = {
  from: string
  to: string
  text: string
  askedAt: number
  start?: number
  chip?: HTMLElement
}

type ColorName = "primary" | "success" | "warning" | "border" | "quiet"

const COLOR_VARIABLES: Record<ColorName, string> = {
  primary: "--primary-text",
  success: "--success",
  warning: "--warning",
  border: "--border",
  quiet: "--muted-foreground",
}

const STATUS_COLORS: Partial<Record<OverviewStatus, ColorName>> = {
  working: "primary",
  asks: "warning",
  job: "success",
  unread: "primary",
}

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 }

function tweenValue({ from, to, start, duration }: Tween, now: number) {
  const progress = Math.min(1, Math.max(0, (now - start) / duration))
  return from + (to - from) * progress
}

function phaseOf(key: string) {
  let hash = 0
  for (const character of key)
    hash = (hash * 31 + character.charCodeAt(0)) % 997
  return (hash * 0.618034) % 1
}

function prefersReducedMotion() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches
}

export class OverviewEngine {
  readonly #items = new Map<string, Item>()
  #messages: Array<Message> = []
  #bounds: OverviewBounds = { width: 1, height: 1 }
  #size: OverviewBounds = { width: 0, height: 0 }
  #insets = NO_INSETS
  #minFitZoom = 0.3
  #camera: Camera = { x: 0, y: 0, zoom: 1 }
  #cameraMove: { from: Camera; to: Camera; start: number } | undefined
  #velocity: Point = { x: 0, y: 0 }
  #follows = true
  #card: HeldCard | undefined
  #closedCard: { at: Point; time: number } | undefined
  #isStarted = false
  #hovered: string | undefined
  #letGoOfPointers: (() => void) | undefined
  #surface: HTMLElement | undefined
  #canvas: HTMLCanvasElement | undefined
  #world: HTMLElement | undefined
  #colors: Record<ColorName, string> = {
    primary: "",
    success: "",
    warning: "",
    border: "",
    quiet: "",
  }
  #frame = 0
  #lastFrame = 0
  #lastDraw = 0
  #isDirty = true
  #view: OverviewView = { places: [], zoom: 1, isFar: false, isFitted: true }
  readonly #listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  readonly view = () => this.#view

  attach(
    surface: HTMLElement,
    canvas: HTMLCanvasElement,
    world: HTMLElement,
    { insets, minFitZoom }: { insets: Insets; minFitZoom: number }
  ) {
    this.#surface = surface
    this.#canvas = canvas
    this.#world = world
    this.#insets = insets
    this.#minFitZoom = minFitZoom
    this.#readColors()
    const resize = new ResizeObserver(() => this.#resize())
    resize.observe(surface)
    this.#resize()
    const theme = new MutationObserver(() => {
      this.#readColors()
      this.#wake()
    })
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    })
    const stopGestures = this.#listen(surface)
    this.#wake()
    return () => {
      resize.disconnect()
      theme.disconnect()
      stopGestures()
      cancelAnimationFrame(this.#frame)
      this.#frame = 0
      for (const message of this.#messages) message.chip?.remove()
      this.#messages = []
      this.#surface = this.#canvas = this.#world = undefined
    }
  }

  readonly attachNode = (key: string, element: HTMLElement) => {
    const item = this.#items.get(key)
    if (item) {
      item.element = element
      this.#placeElement(item)
    }
    return () => {
      if (item?.element === element) item.element = undefined
    }
  }

  setScene({ places, bounds }: OverviewScene) {
    const now = performance.now()
    const isFirst = !this.#isStarted
    const keys = new Set(places.map(({ node }) => node.key))
    for (const place of places) {
      const item = this.#items.get(place.node.key)
      if (item) this.#update(item, place, now)
      else this.#add(place, now, isFirst)
    }
    for (const [key, item] of this.#items) {
      if (keys.has(key) || item.isLeaving) continue
      item.isLeaving = true
      item.appear = {
        from: item.shown,
        to: 0,
        start: now,
        duration: LEAVE_MS,
      }
    }
    this.#bounds = bounds
    if (places.length > 0) {
      this.#isStarted = true
      if (this.#follows && !this.#card)
        this.#moveToFit(isFirst, this.#minFitZoom)
    }
    this.#publish(true)
    this.#wake()
  }

  addMessage(from: string, to: string, text: string) {
    if (!this.#surface || document.hidden) return
    this.#messages.push({ from, to, text, askedAt: performance.now() })
    if (this.#messages.length > MAX_MESSAGES)
      this.#messages.shift()?.chip?.remove()
    this.#wake()
  }

  holdCard(
    element: HTMLElement,
    { corner, isPinned }: { corner: Point | undefined; isPinned: boolean }
  ) {
    const surface = this.#surface?.getBoundingClientRect()
    const at =
      corner && surface
        ? { x: corner.x - surface.left, y: corner.y - surface.top }
        : {
            x: (this.#size.width - element.offsetWidth) / 2,
            y: (this.#size.height - element.offsetHeight) * 0.4,
          }
    const card = { element, at: this.#toWorld(at), isPinned }
    this.#card = card
    this.#cameraMove = undefined
    this.#velocity = { x: 0, y: 0 }
    this.#keepCardInView()
    const resize = new ResizeObserver(() => {
      if (!element.hasAttribute("data-launched")) this.#keepCardInView()
    })
    resize.observe(element)
    return () => {
      resize.disconnect()
      if (this.#card !== card) return
      this.#card = undefined
      if (!isPinned) this.#closedCard = { at: card.at, time: performance.now() }
      if (this.#isStarted && this.#follows)
        this.#moveToFit(false, this.#minFitZoom)
    }
  }

  flyFromCard(key: string) {
    const item = this.#items.get(key)
    const card = this.#card
    if (!item || !card || prefersReducedMotion()) return
    const surface = this.#surface!.getBoundingClientRect()
    const box = card.element.getBoundingClientRect()
    const now = performance.now()
    item.from = card.isPinned
      ? this.#toWorld({
          x:
            box.left -
            surface.left +
            (box.width - item.place.width * this.#camera.zoom) / 2,
          y: box.bottom - surface.top - item.place.height * this.#camera.zoom,
        })
      : card.at
    item.position = { ...item.from }
    item.movedAt = now
    item.appear = { from: 1, to: 1, start: now, duration: 1 }
    item.shown = 1
    item.ripple = { start: now + MOVE_MS, color: "primary" }
    this.#wake()
  }

  hover(key: string | undefined) {
    if (this.#hovered === key) return
    this.#hovered = key
    this.#wake()
  }

  fit() {
    this.#follows = true
    this.#moveToFit(false)
  }

  zoomBy(factor: number) {
    this.zoomTo((this.#cameraMove?.to ?? this.#camera).zoom * factor)
  }

  zoomTo(zoom: number) {
    const middle = { x: this.#size.width / 2, y: this.#size.height / 2 }
    this.#leaveFit()
    this.#moveCamera(zoomAt(this.#camera, middle, zoom))
  }

  show(key: string) {
    const item = this.#items.get(key)
    if (!item) return
    const { width, height } = item.place
    const zoom = Math.max(this.#camera.zoom, 0.8)
    this.#leaveFit()
    this.#moveCamera({
      zoom,
      x: this.#size.width / 2 - (item.to.x + width / 2) * zoom,
      y: this.#size.height / 2 - (item.to.y + height / 2) * zoom,
    })
  }

  showGroup(key: string) {
    const group = [...this.#items.values()].filter(
      (item) => !item.isLeaving && this.#isInGroup(item, key)
    )
    if (group.length === 0) return
    const box = boxAround(
      group.map(({ place, to }) => ({
        ...to,
        width: place.width,
        height: place.height,
      }))
    )
    this.#leaveFit()
    this.#moveCamera(fitBox(box, this.#size, this.#insets))
  }

  letGoOfPointers() {
    this.#letGoOfPointers?.()
  }

  keepInView(key: string) {
    const item = this.#items.get(key)
    if (!item) return
    const { zoom, x, y } = this.#camera
    const left = item.position.x * zoom + x
    const top = item.position.y * zoom + y
    const isInside =
      left >= 0 &&
      top >= 0 &&
      left + item.place.width * zoom <= this.#size.width &&
      top + item.place.height * zoom <= this.#size.height
    if (!isInside) this.show(key)
  }

  #toWorld({ x, y }: Point): Point {
    const { zoom } = this.#camera
    return { x: (x - this.#camera.x) / zoom, y: (y - this.#camera.y) / zoom }
  }

  #keepCardInView() {
    const card = this.#card
    if (!card || card.isPinned) return
    const { x, y, zoom } = this.#camera
    const within = (start: number, size: number, room: number) =>
      Math.max(CARD_MARGIN, Math.min(start, room - size))
    card.at = this.#toWorld({
      x: within(
        card.at.x * zoom + x,
        card.element.offsetWidth,
        this.#size.width - CARD_MARGIN
      ),
      y: within(
        card.at.y * zoom + y,
        card.element.offsetHeight,
        this.#size.height - CARD_BOTTOM_MARGIN
      ),
    })
    this.#placeCard()
  }

  #placeCard() {
    const card = this.#card
    if (!card || card.isPinned) return
    const { x, y, zoom } = this.#camera
    card.element.style.transform = `translate(${Math.round(card.at.x * zoom + x)}px, ${Math.round(card.at.y * zoom + y)}px)`
  }

  #add(place: OverviewPlace, now: number, isFirst: boolean) {
    const at = { x: place.x, y: place.y }
    const isCalm = isFirst || prefersReducedMotion()
    const closed = this.#closedCard
    if (
      place.node.kind === "draft" &&
      !isCalm &&
      closed &&
      now - closed.time < CLOSED_CARD_MS
    ) {
      this.#items.set(place.node.key, {
        place,
        from: closed.at,
        to: at,
        movedAt: now,
        position: closed.at,
        appear: { from: 1, to: 1, start: now, duration: 1 },
        shown: 1,
        isLeaving: false,
      })
      return
    }
    const duration = isCalm ? 260 : APPEAR_MS
    this.#items.set(place.node.key, {
      place,
      from: at,
      to: at,
      movedAt: -Infinity,
      position: at,
      appear: { from: isCalm ? 0.6 : 0, to: 1, start: now, duration },
      shown: 0,
      isLeaving: false,
      ...(isCalm
        ? {}
        : {
            ripple: {
              start: now + duration * LINE_SHARE,
              color: STATUS_COLORS[place.node.status] ?? "quiet",
            },
          }),
    })
  }

  #update(item: Item, place: OverviewPlace, now: number) {
    const before = item.place.node.status
    const after = place.node.status
    if (item.isLeaving) {
      item.isLeaving = false
      item.appear = {
        from: item.shown,
        to: 1,
        start: now,
        duration: APPEAR_MS,
      }
    }
    if (place.x !== item.to.x || place.y !== item.to.y) {
      item.from = { ...item.position }
      item.to = { x: place.x, y: place.y }
      item.movedAt = prefersReducedMotion() ? -Infinity : now
    }
    const hasFinished =
      before === "working" && (after === "done" || after === "unread")
    if (
      (hasFinished || (after === "asks" && before !== "asks")) &&
      !prefersReducedMotion()
    )
      item.ripple = { start: now, color: hasFinished ? "success" : "warning" }
    item.place = place
  }

  #readColors() {
    const style = this.#surface && getComputedStyle(this.#surface)
    if (!style) return
    for (const name of Object.keys(COLOR_VARIABLES) as Array<ColorName>)
      this.#colors[name] = style.getPropertyValue(COLOR_VARIABLES[name]).trim()
  }

  #resize() {
    const surface = this.#surface
    const canvas = this.#canvas
    if (!surface || !canvas) return
    const width = surface.clientWidth
    const height = surface.clientHeight
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    this.#size = { width, height }
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    if (this.#card) this.#keepCardInView()
    else if (this.#isStarted && this.#follows)
      this.#moveToFit(true, this.#minFitZoom)
    this.#isDirty = true
    this.#render(performance.now())
    this.#wake()
  }

  #moveToFit(isInstant: boolean, minZoom?: number) {
    const camera = fitCamera(this.#bounds, this.#size, this.#insets, minZoom)
    if (isInstant) {
      this.#camera = camera
      this.#cameraMove = undefined
    } else this.#moveCamera(camera)
    this.#publish()
    this.#wake()
  }

  #moveCamera(to: Camera) {
    this.#velocity = { x: 0, y: 0 }
    if (prefersReducedMotion()) {
      this.#camera = to
      this.#cameraMove = undefined
    } else
      this.#cameraMove = {
        from: this.#camera,
        to,
        start: performance.now(),
      }
    this.#publish()
    this.#wake()
  }

  #leaveFit() {
    this.#follows = false
  }

  #setCamera(camera: Camera) {
    this.#leaveFit()
    this.#cameraMove = undefined
    this.#camera = camera
    this.#publish()
    this.#wake()
  }

  #publish(hasNewPlaces = false) {
    const zoom = Math.round(this.#camera.zoom * 100) / 100
    const isFar = this.#camera.zoom < FAR_ZOOM
    const current = this.#view
    if (
      !hasNewPlaces &&
      current.zoom === zoom &&
      current.isFar === isFar &&
      current.isFitted === this.#follows
    )
      return
    this.#view = {
      zoom,
      isFar,
      isFitted: this.#follows,
      places: hasNewPlaces
        ? [...this.#items.values()].map(({ place, isLeaving }) => ({
            ...place,
            isLeaving,
          }))
        : current.places,
    }
    for (const listener of this.#listeners) listener()
  }

  #wake() {
    this.#isDirty = true
    if (!this.#frame && this.#surface)
      this.#frame = requestAnimationFrame(this.#tick)
  }

  readonly #tick = (now: number) => {
    this.#frame = 0
    if (!this.#surface) return
    const elapsed = Math.min(64, now - (this.#lastFrame || now))
    this.#lastFrame = now
    const isMoving = this.#step(now, elapsed)
    const isAmbient = this.#hasAmbientMotion()
    if (
      isMoving ||
      this.#isDirty ||
      (isAmbient && now - this.#lastDraw >= AMBIENT_FRAME_MS)
    )
      this.#render(now)
    if (isMoving || isAmbient || this.#isDirty)
      this.#frame = requestAnimationFrame(this.#tick)
    else this.#lastFrame = 0
  }

  #hasAmbientMotion() {
    if (prefersReducedMotion()) return false
    for (const { place, isLeaving } of this.#items.values())
      if (
        !isLeaving &&
        (place.node.status === "asks" ||
          ((place.node.status === "working" || place.node.status === "job") &&
            place.parentKey))
      )
        return true
    return false
  }

  #step(now: number, elapsed: number) {
    let isMoving = this.#stepCamera(now, elapsed)
    let hasGone = false
    for (const [key, item] of this.#items) {
      const moved = Math.min(1, (now - item.movedAt) / MOVE_MS)
      const at = easeInOut(moved)
      item.position = {
        x: item.from.x + (item.to.x - item.from.x) * at,
        y: item.from.y + (item.to.y - item.from.y) * at,
      }
      const shown = tweenValue(item.appear, now)
      if (moved < 1 || shown !== item.appear.to || item.ripple) isMoving = true
      item.shown = shown
      if (item.ripple && now - item.ripple.start > RIPPLE_MS)
        item.ripple = undefined
      if (item.isLeaving && shown === 0) {
        this.#items.delete(key)
        hasGone = true
      }
    }
    if (hasGone) this.#publish(true)
    return this.#stepMessages(now) || isMoving || hasGone
  }

  #stepCamera(now: number, elapsed: number) {
    const move = this.#cameraMove
    if (move) {
      const progress = Math.min(1, (now - move.start) / CAMERA_MS)
      const at = easeInOut(progress)
      const between = (from: number, to: number) => from + (to - from) * at
      this.#camera = {
        x: between(move.from.x, move.to.x),
        y: between(move.from.y, move.to.y),
        zoom: between(move.from.zoom, move.to.zoom),
      }
      if (progress === 1) this.#cameraMove = undefined
      this.#publish()
      return true
    }
    const speed = Math.hypot(this.#velocity.x, this.#velocity.y)
    if (speed < 0.02) return false
    this.#camera = {
      ...this.#camera,
      x: this.#camera.x + this.#velocity.x * elapsed,
      y: this.#camera.y + this.#velocity.y * elapsed,
    }
    const decay = Math.exp(-elapsed / INERTIA_MS)
    this.#velocity = {
      x: this.#velocity.x * decay,
      y: this.#velocity.y * decay,
    }
    return true
  }

  #stepMessages(now: number) {
    const lastStart = new Map<string, number>()
    this.#messages = this.#messages.filter((message) => {
      const line = [message.from, message.to].toSorted().join()
      if (message.start === undefined) {
        const isReady = [message.from, message.to].every(
          (key) => (this.#items.get(key)?.shown ?? 0) > 0.9
        )
        if (!isReady) return now - message.askedAt < MESSAGE_PATIENCE_MS
        const after = lastStart.get(line) ?? -Infinity
        message.start = Math.max(now, after + MESSAGE_STAGGER_MS)
        message.chip = this.#makeChip(message.text)
      }
      lastStart.set(line, message.start)
      const isGone =
        !this.#items.has(message.from) || !this.#items.has(message.to)
      if (!isGone && now < message.start + MESSAGE_MS) return true
      message.chip?.remove()
      const target = this.#items.get(message.to)
      if (target && !target.ripple && !prefersReducedMotion())
        target.ripple = { start: now, color: "primary" }
      return false
    })
    return this.#messages.length > 0
  }

  #makeChip(text: string) {
    const chip = document.createElement("div")
    chip.className =
      "pointer-events-none absolute top-0 left-0 z-20 origin-bottom max-w-64 truncate rounded-md bg-primary px-2 py-1 text-[11px] leading-4 font-medium text-primary-foreground opacity-0 shadow-md"
    chip.dataset.overviewMessage = ""
    chip.textContent = text
    chip.hidden = !text
    this.#world?.append(chip)
    return chip
  }

  #curveBetween(fromKey: string, toKey: string): Curve | undefined {
    const from = this.#items.get(fromKey)
    const to = this.#items.get(toKey)
    if (!from || !to) return undefined
    const right = (item: Item): Point => ({
      x: item.position.x + item.place.width,
      y: item.position.y + item.place.height / 2,
    })
    const left = (item: Item): Point => ({
      x: item.position.x,
      y: item.position.y + item.place.height / 2,
    })
    if (from.place.parentKey === toKey) {
      const [a, b, c, d] = this.#curveBetween(toKey, fromKey)!
      return [d, c, b, a]
    }
    if (to.place.parentKey === fromKey || left(to).x > right(from).x) {
      const start = right(from)
      const end = left(to)
      const bend = Math.max(40, (end.x - start.x) * 0.5)
      return [
        start,
        { x: start.x + bend, y: start.y },
        { x: end.x - bend, y: end.y },
        end,
      ]
    }
    const isBelow = to.position.y > from.position.y
    const edge = (item: Item, isBottom: boolean): Point => ({
      x: item.position.x + item.place.width / 2,
      y: item.position.y + (isBottom ? item.place.height : 0),
    })
    const start = edge(from, isBelow)
    const end = edge(to, !isBelow)
    const bend = Math.max(40, Math.abs(end.y - start.y) * 0.5)
    const sign = isBelow ? 1 : -1
    return [
      start,
      { x: start.x, y: start.y + bend * sign },
      { x: end.x, y: end.y - bend * sign },
      end,
    ]
  }

  #isInGroup(item: Item, key: string) {
    for (
      let current: Item | undefined = item;
      current;
      current = this.#items.get(current.place.parentKey ?? "")
    )
      if (current.place.node.key === key) return true
    return false
  }

  #isNearHovered(item: Item) {
    const hovered = this.#items.get(this.#hovered ?? "")
    if (!hovered) return false
    return (
      this.#isInGroup(item, hovered.place.node.key) ||
      this.#isInGroup(hovered, item.place.node.key)
    )
  }

  #placeElement(item: Item) {
    const { element, position, shown, place } = item
    if (!element) return
    const open = place.parentKey
      ? Math.max(0, (shown - LINE_SHARE) / (1 - LINE_SHARE))
      : shown
    const eased = easeOut(open)
    element.style.transform = `translate(${position.x}px, ${position.y}px) scale(${0.86 + 0.14 * eased})`
    element.style.opacity = String(eased)
  }

  #render(now: number) {
    const context = this.#canvas?.getContext("2d")
    const world = this.#world
    if (!context || !world) return
    this.#isDirty = false
    this.#lastDraw = now
    const { x, y, zoom } = this.#camera
    world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`
    for (const item of this.#items.values()) this.#placeElement(item)
    this.#placeCard()

    const ratio = this.#canvas!.width / Math.max(1, this.#size.width)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, this.#size.width, this.#size.height)
    this.#drawGrid(context)
    context.setTransform(ratio * zoom, 0, 0, ratio * zoom, x * ratio, y * ratio)
    context.lineCap = "round"
    for (const item of this.#items.values()) this.#drawLine(context, item, now)
    for (const item of this.#items.values()) this.#drawRings(context, item, now)
    for (const message of this.#messages)
      this.#drawMessage(context, message, now)
    context.globalAlpha = 1
  }

  #drawGrid(context: CanvasRenderingContext2D) {
    const { x, y, zoom } = this.#camera
    const step = GRID * zoom * (zoom < FAR_ZOOM ? 4 : 1)
    const { width, height } = this.#size
    context.strokeStyle = this.#colors.border
    context.globalAlpha = 0.45
    context.lineWidth = 0.5
    context.beginPath()
    for (let left = ((x % step) + step) % step; left < width; left += step) {
      context.moveTo(left, 0)
      context.lineTo(left, height)
    }
    for (let top = ((y % step) + step) % step; top < height; top += step) {
      context.moveTo(0, top)
      context.lineTo(width, top)
    }
    context.stroke()
  }

  #strokeCurve(context: CanvasRenderingContext2D, [a, b, c, d]: Curve) {
    context.beginPath()
    context.moveTo(a.x, a.y)
    context.bezierCurveTo(b.x, b.y, c.x, c.y, d.x, d.y)
    context.stroke()
  }

  #drawTrail(
    context: CanvasRenderingContext2D,
    curve: Curve,
    head: number,
    length: number,
    alpha: number
  ) {
    const parts = 22
    context.lineCap = "butt"
    for (let part = 0; part < parts; part++) {
      const start = head - length * (1 - part / parts)
      const end = head - length * (1 - (part + 1) / parts)
      if (end <= 0 || start >= 1) continue
      const from = curvePoint(curve, Math.max(0, start))
      const to = curvePoint(curve, Math.min(1, end))
      context.globalAlpha = alpha * ((part + 1) / parts) ** 1.7
      context.beginPath()
      context.moveTo(from.x, from.y)
      context.lineTo(to.x, to.y)
      context.stroke()
    }
    context.lineCap = "round"
  }

  #drawLine(context: CanvasRenderingContext2D, item: Item, now: number) {
    const { parentKey, node } = item.place
    if (!parentKey) return
    const curve = this.#curveBetween(parentKey, node.key)
    if (!curve) return
    const drawn = easeInOut(Math.min(1, item.shown / LINE_SHARE))
    if (drawn <= 0) return
    const color = STATUS_COLORS[node.status]
    const isNear = this.#isNearHovered(item)
    context.strokeStyle = this.#colors[color ?? "quiet"]
    context.lineWidth = isNear ? 2 : 1.4
    context.globalAlpha = isNear ? 0.95 : color ? 0.42 : 0.28
    this.#strokeCurve(context, drawn < 1 ? curveStart(curve, drawn) : curve)
    const flows = node.status === "working" || node.status === "job"
    if (!flows || drawn < 1 || prefersReducedMotion()) return
    const towardParent = this.#curveBetween(node.key, parentKey)
    if (!towardParent) return
    const head = ((now / FLOW_MS + phaseOf(node.key)) % 1) * 1.3
    context.lineWidth = 2
    this.#drawTrail(context, towardParent, head, 0.3, 0.75)
  }

  #drawRings(context: CanvasRenderingContext2D, item: Item, now: number) {
    const { place, position, ripple, shown } = item
    const radius = place.isRoot ? 12 : 9
    const ring = (spread: number) => {
      context.beginPath()
      context.roundRect(
        position.x - spread,
        position.y - spread,
        place.width + spread * 2,
        place.height + spread * 2,
        radius + spread
      )
      context.stroke()
    }
    if (ripple && now >= ripple.start) {
      const age = (now - ripple.start) / RIPPLE_MS
      context.strokeStyle = this.#colors[ripple.color]
      for (const delay of [0, 0.22]) {
        const progress = (age - delay) / (1 - delay)
        if (progress <= 0 || progress >= 1) continue
        context.lineWidth = 1.5
        context.globalAlpha = 0.55 * (1 - progress) ** 1.5
        ring(easeOut(progress) * 26)
      }
    }
    if (
      place.node.status === "asks" &&
      shown === 1 &&
      !prefersReducedMotion()
    ) {
      const wave = (1 - Math.cos((now / PULSE_MS) * Math.PI * 2)) / 2
      context.strokeStyle = this.#colors.warning
      context.lineWidth = 4
      context.globalAlpha = 0.1 + 0.24 * wave
      ring(3 + wave)
    }
  }

  #drawMessage(
    context: CanvasRenderingContext2D,
    message: Message,
    now: number
  ) {
    const { start, chip } = message
    if (start === undefined || !chip || now < start) return
    const curve = this.#curveBetween(message.from, message.to)
    if (!curve) return
    const age = Math.min(1, (now - start) / MESSAGE_MS)
    const isCalm = prefersReducedMotion()
    const head = isCalm ? 0.5 : easeInOut(age)
    const fade = Math.min(1, age / 0.12, (1 - age) / 0.16)
    const at = curvePoint(curve, head)
    const isLinked =
      this.#items.get(message.to)?.place.parentKey === message.from ||
      this.#items.get(message.from)?.place.parentKey === message.to
    context.strokeStyle = context.fillStyle = this.#colors.primary
    if (!isLinked) {
      context.lineWidth = 1.4
      context.globalAlpha = 0.35 * fade
      context.setLineDash([3, 6])
      this.#strokeCurve(context, curve)
      context.setLineDash([])
    }
    if (!isCalm) {
      context.lineWidth = 3
      this.#drawTrail(context, curve, head, 0.34, fade)
      context.globalAlpha = 0.18 * fade
      context.beginPath()
      context.arc(at.x, at.y, 11, 0, Math.PI * 2)
      context.fill()
      context.globalAlpha = fade
      context.beginPath()
      context.arc(at.x, at.y, 4, 0, Math.PI * 2)
      context.fill()
    }
    const chipScale = Math.min(2.4, Math.max(1, 0.85 / this.#camera.zoom))
    chip.style.opacity = String(fade)
    chip.style.transform = `translate(${at.x}px, ${at.y - 16}px) translate(-50%, -100%) scale(${chipScale})`
  }

  #listen(surface: HTMLElement) {
    const controller = new AbortController()
    const { signal } = controller
    const pointers = new Map<number, Point>()
    let startedAt: Point | undefined
    let isDragging = false
    let samples: Array<{ at: number; x: number; y: number }> = []
    const local = (event: { clientX: number; clientY: number }): Point => {
      const box = surface.getBoundingClientRect()
      return { x: event.clientX - box.left, y: event.clientY - box.top }
    }
    const middle = () => {
      const points = [...pointers.values()]
      return {
        x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
        y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
      }
    }
    const spread = () => {
      const [first, second] = [...pointers.values()]
      return first && second
        ? Math.hypot(first.x - second.x, first.y - second.y)
        : 0
    }

    this.#letGoOfPointers = () => {
      pointers.clear()
      samples = []
      delete surface.dataset.dragging
    }

    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button > 1) return
      this.#velocity = { x: 0, y: 0 }
      pointers.set(event.pointerId, local(event))
      if (pointers.size === 1) {
        startedAt = local(event)
        isDragging = false
        samples = []
      }
    }
    const onMove = (event: PointerEvent) => {
      if (!pointers.has(event.pointerId)) return
      const before = middle()
      const spreadBefore = spread()
      const point = local(event)
      if (!isDragging) {
        const isPinch = pointers.size > 1
        const isFar =
          startedAt &&
          Math.hypot(point.x - startedAt.x, point.y - startedAt.y) > DRAG_SLOP
        if (!isPinch && !isFar) return
        isDragging = true
        surface.dataset.dragging = ""
        for (const id of pointers.keys())
          if (!surface.hasPointerCapture(id)) surface.setPointerCapture(id)
      }
      pointers.set(event.pointerId, point)
      const after = middle()
      const moved = {
        ...this.#camera,
        x: this.#camera.x + after.x - before.x,
        y: this.#camera.y + after.y - before.y,
      }
      const spreadAfter = spread()
      this.#setCamera(
        spreadBefore > 0 && spreadAfter > 0
          ? zoomAt(moved, after, moved.zoom * (spreadAfter / spreadBefore))
          : moved
      )
      samples = [
        ...samples.filter(({ at }) => event.timeStamp - at < 90),
        { at: event.timeStamp, ...after },
      ]
    }
    const onUp = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return
      if (pointers.size > 0) {
        samples = []
        return
      }
      delete surface.dataset.dragging
      const first = samples[0]
      const last = samples.at(-1)
      if (
        isDragging &&
        first &&
        last &&
        last.at > first.at &&
        event.timeStamp - last.at < 60 &&
        !prefersReducedMotion()
      ) {
        const time = last.at - first.at
        this.#velocity = {
          x: (last.x - first.x) / time,
          y: (last.y - first.y) / time,
        }
        this.#wake()
      }
    }
    const onClick = (event: MouseEvent) => {
      if (!isDragging) return
      isDragging = false
      event.preventDefault()
      event.stopPropagation()
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
      this.#velocity = { x: 0, y: 0 }
      if (event.ctrlKey || event.metaKey) {
        const change = Math.max(-60, Math.min(60, event.deltaY * unit))
        this.#setCamera(
          zoomAt(
            this.#camera,
            local(event),
            this.#camera.zoom * Math.exp(-change / 110)
          )
        )
        return
      }
      const isSideways = event.shiftKey && event.deltaX === 0
      this.#setCamera({
        ...this.#camera,
        x: this.#camera.x - (isSideways ? event.deltaY : event.deltaX) * unit,
        y: this.#camera.y - (isSideways ? 0 : event.deltaY) * unit,
      })
    }
    let gestureZoom = 1
    const onGesture = (event: Event) => {
      event.preventDefault()
      if (pointers.size > 0) return
      const gesture = event as Event & {
        scale: number
        clientX: number
        clientY: number
      }
      if (event.type === "gesturestart") gestureZoom = this.#camera.zoom
      else if (event.type === "gesturechange")
        this.#setCamera(
          zoomAt(this.#camera, local(gesture), gestureZoom * gesture.scale)
        )
    }

    surface.addEventListener("pointerdown", onDown, { signal })
    surface.addEventListener("pointermove", onMove, { signal })
    surface.addEventListener("pointerup", onUp, { signal })
    surface.addEventListener("pointercancel", onUp, { signal })
    surface.addEventListener("click", onClick, { signal, capture: true })
    surface.addEventListener("wheel", onWheel, { signal, passive: false })
    for (const type of ["gesturestart", "gesturechange", "gestureend"])
      surface.addEventListener(type, onGesture, { signal, passive: false })
    return () => controller.abort()
  }
}
