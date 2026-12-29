import { registerToolRenderer } from "@/features/smith/tool-renderers/registry"
import type {
  ProjectsColumn,
  RightSidebarDocumentKind,
  RightSidebarPluginTab,
  SmithWebPlugin,
} from "@/features/smith/plugins/contract"
import type { RightSidebarTabValue } from "@/features/smith/right-sidebar-types"

const PLUGIN_ID = /^[a-z][a-z0-9-]*$/

const installed = new Set<string>()
const tabs = new Map<RightSidebarPluginTab["id"], RightSidebarPluginTab>()
const documentKinds = new Map<string, RightSidebarDocumentKind>()
const projectsColumns: Array<() => Promise<ProjectsColumn>> = []
let loadedProjectsColumns: Promise<Array<ProjectsColumn>> | undefined

/** Install one of the web plugins compiled into Smith. */
export function installSmithWebPlugin(plugin: SmithWebPlugin) {
  if (!PLUGIN_ID.test(plugin.id))
    throw new Error(`Invalid Smith web plugin id: ${plugin.id}`)
  if (installed.has(plugin.id))
    throw new Error(`Duplicate Smith web plugin: ${plugin.id}`)
  installed.add(plugin.id)

  plugin.contribute({
    toolRenderer: (name, renderer) => registerToolRenderer(name, renderer),
    projectsColumn: (load) => {
      projectsColumns.push(load)
    },
    rightSidebarTab: (tab) => {
      if (
        tab.id !== `plugin:${plugin.id}` &&
        !tab.id.startsWith(`plugin:${plugin.id}:`)
      )
        throw new Error(
          `Plugin ${plugin.id} cannot add the sidebar tab ${tab.id}`
        )
      if (tabs.has(tab.id))
        throw new Error(`Duplicate right sidebar plugin tab: ${tab.id}`)
      tabs.set(tab.id, { ...tab, feature: tab.feature ?? plugin.id })
    },
    rightSidebarDocument: (kind) => {
      if (!PLUGIN_ID.test(kind.kind))
        throw new Error(`Invalid document kind: ${kind.kind}`)
      if (documentKinds.has(kind.kind))
        throw new Error(`Duplicate document kind: ${kind.kind}`)
      documentKinds.set(kind.kind, {
        ...kind,
        feature: kind.feature ?? plugin.id,
      })
    },
  })
}

/** The columns that web plugins add to the Projects page. One promise. */
export function loadProjectsColumns(): Promise<ReadonlyArray<ProjectsColumn>> {
  loadedProjectsColumns ??= Promise.all(projectsColumns.map((load) => load()))
  return loadedProjectsColumns
}

/** The tabs that available web plugins add to the right sidebar. */
export function rightSidebarPluginTabs(): ReadonlyArray<RightSidebarPluginTab> {
  return [...tabs.values()]
}

/** The kinds of document tabs that web plugins add to the right sidebar. */
export function rightSidebarDocumentKinds(): ReadonlyArray<RightSidebarDocumentKind> {
  return [...documentKinds.values()]
}

/** The tabs that are open until the user closes them. */
export function defaultPluginTabIds() {
  return rightSidebarPluginTabs().flatMap((tab) =>
    tab.onRequest ? [] : tab.id
  )
}

/** The tabs that open only when the user asks for them. */
export function requestedPluginTabIds() {
  return rightSidebarPluginTabs().flatMap((tab) =>
    tab.onRequest ? tab.id : []
  )
}

/** The tabs that go before Smith's own tools, in order. */
export function leadingPluginTabIds() {
  return rightSidebarPluginTabs().flatMap((tab) => (tab.leading ? tab.id : []))
}

/** Load the code of the lazy tabs. */
export function preloadPluginTabs() {
  return Promise.all(
    rightSidebarPluginTabs().map(async (tab) => tab.preload?.())
  )
}

/** The tab that the sidebar of the phone shows when no other tab does. */
export function phoneHomeTab(): RightSidebarTabValue {
  return rightSidebarPluginTabs().find((tab) => tab.fixedOnPhone)?.id ?? "files"
}
