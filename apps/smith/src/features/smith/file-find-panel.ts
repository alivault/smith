import {
  getSearchQuery,
  search,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search"
import { EditorSelection, type Extension } from "@codemirror/state"
import { EditorView, type Panel, type ViewUpdate } from "@codemirror/view"

import {
  findMatches,
  findStatus,
  matchFrom,
  type FindMatches,
} from "@/features/smith/file-find-model"

const MATCH_MARGIN_PX = 48

export type FileFind = {
  view: EditorView
  dom: HTMLElement
  text: string
  status: string
  hasMatches: boolean
}

export function fileFindExtension(
  onChange: (find: FileFind | null) => void
): Extension {
  return search({
    top: true,
    literal: true,
    createPanel: (view) => createFindPanel(view, onChange),
    scrollToMatch,
  })
}

function scrollToMatch({ from, to }: { from: number; to: number }) {
  return EditorView.scrollIntoView(EditorSelection.range(from, to), {
    y: "nearest",
    yMargin: MATCH_MARGIN_PX,
  })
}

function createFindPanel(
  view: EditorView,
  onChange: (find: FileFind | null) => void
): Panel {
  const dom = document.createElement("div")
  let query = getSearchQuery(view.state)
  let found = findMatches(view.state, query)
  const tell = () => onChange(currentFind(view, dom, query, found))
  return {
    dom,
    top: true,
    mount: tell,
    update: (update: ViewUpdate) => {
      const nextQuery = getSearchQuery(update.state)
      const isNewSearch = update.docChanged || !nextQuery.eq(query)
      if (!isNewSearch && !update.selectionSet) return
      query = nextQuery
      if (isNewSearch) found = findMatches(update.state, query)
      tell()
    },
    destroy: () => onChange(null),
  }
}

function currentFind(
  view: EditorView,
  dom: HTMLElement,
  query: SearchQuery,
  found: FindMatches
): FileFind {
  return {
    view,
    dom,
    text: query.search,
    status: query.search ? findStatus(found, view.state.selection.main) : "",
    hasMatches: found.matches.length > 0,
  }
}

export function findText(view: EditorView, text: string) {
  const query = new SearchQuery({ search: text, literal: true })
  const match = matchFrom(
    findMatches(view.state, query),
    view.state.selection.main.from
  )
  view.dispatch({
    userEvent: "select.search",
    effects: [
      setSearchQuery.of(query),
      ...(match ? [scrollToMatch(match)] : []),
    ],
    ...(match ? { selection: { anchor: match.from, head: match.to } } : {}),
  })
}
