export const PLUGIN_BRIDGE = `(() => {
  const start = (() => {
    try {
      return JSON.parse(window.name)
    } catch {
      return { context: {}, colors: {}, colorMode: "light" }
    }
  })()
  const post = (message) => parent.postMessage({ smithPlugin: 1, ...message }, "*")
  const base = document.createElement("style")
  base.textContent = [
    ":where(html) { background: var(--background); color: var(--foreground); accent-color: var(--primary); font: 14px/1.5 ui-sans-serif, system-ui, sans-serif }",
    ":where(body) { margin: 0; padding: 16px }",
    ":where(button, input, select, textarea) { font: inherit; color: inherit }",
    ":where(a) { color: var(--primary-text) }",
  ].join("\\n")
  document.documentElement.append(base)
  const paint = ({ colors, colorMode }) => {
    const { style, dataset } = document.documentElement
    for (const [name, value] of Object.entries(colors ?? {}))
      style.setProperty("--" + name, value)
    style.colorScheme = colorMode
    dataset.colorMode = colorMode
  }
  paint(start)
  let context = Object.freeze({ ...start.context, colorMode: start.colorMode })
  let nextRequest = 0
  const waiting = new Map()
  const listeners = { change: new Set(), context: new Set() }
  const listen = (kind) => (listener) => {
    listeners[kind].add(listener)
    return () => listeners[kind].delete(listener)
  }
  const tell = (kind, value) => {
    for (const listener of listeners[kind]) listener(value)
  }
  window.smith = Object.freeze({
    get context() {
      return context
    },
    run(command, input = {}) {
      const id = ++nextRequest
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject })
        post({ type: "run", id, command, input })
      })
    },
    onChange: listen("change"),
    onContext: listen("context"),
  })
  addEventListener("message", (event) => {
    if (event.source !== parent || event.data?.smithPlugin !== 1) return
    const message = event.data
    if (message.type === "result") {
      const request = waiting.get(message.id)
      waiting.delete(message.id)
      if (message.error === undefined) request?.resolve(message.result)
      else request?.reject(new Error(message.error))
    } else if (message.type === "change") {
      tell("change")
    } else if (message.type === "context") {
      paint(message)
      context = Object.freeze({ ...message.context, colorMode: message.colorMode })
      tell("context", context)
    }
  })
  const report = (message) => post({ type: "error", message: String(message) })
  addEventListener("error", (event) => {
    if (event.target === window)
      report(event.message + (event.lineno ? " (line " + event.lineno + ")" : ""))
    else report("Could not load " + (event.target.src || event.target.href))
  }, true)
  addEventListener("unhandledrejection", (event) =>
    report(event.reason?.message ?? event.reason))
  document.addEventListener("securitypolicyviolation", (event) =>
    report("Blocked: " + event.blockedURI + " (" + event.effectiveDirective + "). A page can load only its own files."))
  addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]")
    if (!link || !/^https?:$/.test(link.protocol)) return
    link.target = "_blank"
    link.rel = "noopener noreferrer"
  }, true)
})()`
