import { StyleModule } from "style-mod"

const GLOBAL_KEYFRAMES = new Set(["cm-blink", "cm-blink2"])

const KEYFRAMES_NAME = /^@keyframes\s+([\w-]+)/

export function isGlobalKeyframesRule(rule: string) {
  const name = KEYFRAMES_NAME.exec(rule.trim())?.[1]
  return name !== undefined && GLOBAL_KEYFRAMES.has(name)
}

type ModuleWithRules = StyleModule & { rules?: Array<string> }

const cleaned = new WeakSet<StyleModule>()

function withoutGlobalKeyframes(module: StyleModule) {
  if (cleaned.has(module)) return
  cleaned.add(module)
  const rules = (module as ModuleWithRules).rules
  if (!Array.isArray(rules)) return
  const kept = rules.filter((rule) => !isGlobalKeyframesRule(rule))
  if (kept.length !== rules.length) rules.splice(0, rules.length, ...kept)
}

let styleElement: HTMLStyleElement | null = null

const mount = StyleModule.mount.bind(StyleModule)

StyleModule.mount = (root, modules, options) => {
  const list: ReadonlyArray<StyleModule> = Array.isArray(modules)
    ? modules
    : [modules as StyleModule]
  for (const module of list) withoutGlobalKeyframes(module)
  const head = "head" in root ? root.head : null
  if (!head) {
    mount(root, modules, options)
    return
  }
  const first = head.firstChild
  mount(root, modules, options)
  if (!styleElement && head.firstChild !== first) {
    const inserted = head.firstChild
    if (inserted?.nodeName === "STYLE") {
      styleElement = inserted as HTMLStyleElement
      head.append(inserted)
    }
  }
}
