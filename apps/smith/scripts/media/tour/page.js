;(({ start, slow, cursor }) => {
  const RealDate = Date
  const realNow = Date.now.bind(Date)
  const now = () => Math.round(start + (realNow() - start) / slow)
  window.Date = class Date extends RealDate {
    constructor(...args) {
      if (args.length) super(...args)
      else super(now())
    }
    static now() {
      return now()
    }
  }

  const performanceNow = performance.now.bind(performance)
  performance.now = () => performanceNow() / slow
  const frame = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (run) => frame((at) => run(at / slow))
  for (const name of ["setTimeout", "setInterval"]) {
    const real = window[name].bind(window)
    window[name] = (run, wait = 0, ...args) => real(run, wait * slow, ...args)
  }

  function glide(element, top, left) {
    const from = { top: element.scrollTop, left: element.scrollLeft }
    const began = performance.now()
    const step = () => {
      const part = Math.min(1, (performance.now() - began) / 420)
      const eased = 1 - (1 - part) ** 3
      element.scrollTop = from.top + (top - from.top) * eased
      element.scrollLeft = from.left + (left - from.left) * eased
      if (part < 1) requestAnimationFrame(step)
    }
    step()
  }
  const scrollTo = Reflect.get(Element.prototype, "scrollTo")
  Element.prototype.scrollTo = function (options, ...rest) {
    if (options?.behavior !== "smooth")
      return scrollTo.call(this, options, ...rest)
    glide(this, options.top ?? this.scrollTop, options.left ?? this.scrollLeft)
  }

  window.tourReveal = (element) => {
    const strip = element.closest('[role="tablist"]') ?? element.parentElement
    let scroller = strip
    while (scroller && scroller.scrollWidth <= scroller.clientWidth + 1)
      scroller = scroller.parentElement
    if (!scroller) return
    const item = element.getBoundingClientRect()
    const view = scroller.getBoundingClientRect()
    const over =
      item.right > view.right - 24
        ? item.right - view.right + 48
        : item.left < view.left + 8
          ? item.left - view.left - 24
          : 0
    if (over) glide(scroller, scroller.scrollTop, scroller.scrollLeft + over)
  }

  if (!cursor || window !== window.top) return

  const SHAPES = {
    default: `<path d="M3 1.5v18.2l4.8-4.5 3 7 3.3-1.4-3-6.9h6.6z"/>`,
    pointer: `<path d="M9 1.2c-1.1 0-1.9.9-1.9 1.9v9.3l-1.6-1.7c-.8-.8-2-.8-2.7 0-.7.7-.7 1.8-.1 2.6l4.7 6.3c.9 1.2 2.2 1.9 3.7 1.9h3.6c2.7 0 4.8-2.1 4.8-4.8v-5.2c0-1-.8-1.8-1.8-1.8-.4 0-.8.1-1 .3-.2-.8-.9-1.3-1.7-1.3-.4 0-.8.1-1.1.4-.3-.6-.9-1-1.6-1-.4 0-.7.1-1 .3V3.1c0-1-.9-1.9-1.9-1.9z" transform="translate(1.5 0)"/>`,
    grab: `<path d="M7.2 11.6V8.4c0-.9.7-1.5 1.5-1.5.5 0 1 .3 1.3.7.2-.8.8-1.3 1.6-1.3.7 0 1.3.4 1.5 1.1.3-.3.7-.5 1.2-.5.9 0 1.5.7 1.5 1.6v.5c.3-.2.6-.3.9-.3.9 0 1.5.7 1.5 1.5v5.6c0 3-2.2 5.2-5 5.2h-1.9c-2 0-3.5-1-4.4-2.7l-2.1-4c-.4-.8-.2-1.6.4-2 .7-.5 1.5-.3 2 .3z"/><path d="M10.2 8.4v2.2M13.1 7.8v2.6M16 8.5v2" fill="none" stroke-width="1.1"/>`,
    text: `<path d="M8.2 3.2c1.5 0 2.5.4 3.3 1.2.8-.8 1.8-1.2 3.3-1.2v1.7c-1.5 0-2.4.5-2.4 1.8v3.6h1.4v1.6h-1.4v4.5c0 1.3.9 1.8 2.4 1.8v1.7c-1.5 0-2.5-.4-3.3-1.2-.8.8-1.8 1.2-3.3 1.2v-1.7c1.5 0 2.4-.5 2.4-1.8v-4.5H9.2v-1.6h1.4V6.7c0-1.3-.9-1.8-2.4-1.8z"/>`,
    resize: `<path d="M1 12l5.5-5v3.6h2.7V5h1.9v14H9.2v-5.6H6.5V17zM23 12l-5.5-5v3.6h-2.7V5h-1.9v14h1.9v-5.6h2.7V17z"/>`,
    resizeRow: `<path d="M12 1l5 5.5h-3.6v2.7H19v1.9H5V9.2h5.6V6.5H7zM12 23l-5-5.5h3.6v-2.7H5v-1.9h14v1.9h-5.6v2.7H17z"/>`,
  }
  const HOTSPOTS = {
    default: [3, 1.5],
    pointer: [10.5, 1.5],
    grab: [11, 12],
    text: [11.5, 11],
    resize: [12, 12],
    resizeRow: [12, 12],
  }
  const CURSORS = {
    pointer: "pointer",
    text: "text",
    grab: "grab",
    grabbing: "grab",
    "col-resize": "resize",
    "ew-resize": "resize",
    "row-resize": "resizeRow",
    "ns-resize": "resizeRow",
  }
  const SIZE = 33
  const layer = document.createElement("div")
  layer.dataset.tourCursor = ""
  layer.style.cssText =
    "position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden"
  const ring = document.createElement("div")
  ring.style.cssText =
    "position:absolute;left:0;top:0;width:44px;height:44px;margin:-22px;border-radius:50%;background:rgb(10 132 255 / 0.35);border:1.5px solid rgb(10 132 255 / 0.8);box-sizing:border-box;opacity:0"
  const arrow = document.createElement("div")
  arrow.style.cssText = `position:absolute;left:0;top:0;width:${SIZE}px;height:${SIZE}px;transform-origin:0 0;filter:drop-shadow(0 1.5px 2.5px rgb(0 0 0 / 0.4))`
  layer.append(ring, arrow)
  const place = { x: 0, y: 0, scale: 1, shape: "" }
  const show = () => {
    const [left, top] = HOTSPOTS[place.shape]
    const unit = SIZE / 24
    arrow.style.transform = `translate(${place.x}px, ${place.y}px) scale(${place.scale}) translate(${-left * unit}px, ${-top * unit}px)`
  }
  const setShape = (shape) => {
    if (place.shape === shape) return
    place.shape = shape
    arrow.innerHTML = `<svg viewBox="0 0 24 24" width="${SIZE}" height="${SIZE}" fill="#000" stroke="#fff" stroke-width="2.4" stroke-linejoin="round" paint-order="stroke">${SHAPES[shape]}</svg>`
  }
  setShape("default")
  window.tourCursor = {
    move(x, y, shape) {
      place.x = x
      place.y = y
      if (!layer.isConnected) document.documentElement.append(layer)
      const under = document.elementFromPoint(x, y)
      const css = under ? getComputedStyle(under).cursor : "default"
      const typing = under?.closest("textarea, input:not([type=range])")
      const press = under?.closest(
        "a[href], button, [role=option], [role=menuitem], [role=tab], [role=radio], [cmdk-item], label, summary"
      )
      setShape(
        shape ??
          CURSORS[css] ??
          (typing ? "text" : press ? "pointer" : "default")
      )
      show()
    },
    press(down) {
      const from = place.scale
      const to = down ? 0.84 : 1
      const began = performance.now()
      const step = () => {
        const part = Math.min(1, (performance.now() - began) / 110)
        place.scale = from + (to - from) * part
        show()
        if (part < 1) requestAnimationFrame(step)
      }
      step()
      if (!down) return
      ring.style.left = `${place.x}px`
      ring.style.top = `${place.y}px`
      ring.animate(
        [
          { opacity: 0.9, transform: "scale(0.25)" },
          { opacity: 0, transform: "scale(1.15)" },
        ],
        { duration: 480, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" }
      )
    },
  }
})(TOUR)
