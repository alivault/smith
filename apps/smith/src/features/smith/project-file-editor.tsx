import * as React from "react"
import "@/features/smith/codemirror-styles"
import { indentWithTab } from "@codemirror/commands"
import {
  HighlightStyle,
  LanguageDescription,
  LanguageSupport,
  LRLanguage,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language"
import { cssLanguage } from "@codemirror/lang-css"
import { jsonLanguage } from "@codemirror/lang-json"
import { yamlLanguage } from "@codemirror/lang-yaml"
import { languages } from "@codemirror/language-data"
import {
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
} from "@codemirror/state"
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view"
import { openSearchPanel } from "@codemirror/search"
import { styleTags, tags } from "@lezer/highlight"
import { basicSetup } from "codemirror"
import { createPortal } from "react-dom"

import { useLatestRef } from "@/features/smith/app-shell-common"
import { FileFindBar } from "@/features/smith/file-find-bar"
import {
  fileFindExtension,
  type FileFind,
} from "@/features/smith/file-find-panel"
import type { FileReveal } from "@/features/smith/file-reveal"
import {
  fileLineCommentSnippet,
  formatComposerFileLineCommentReference,
} from "@/features/smith/composer-utils"
import { LineCommentForm } from "@/features/smith/line-comment-form"
import { LineCommentNote } from "@/features/smith/line-comment-note"
import {
  fileCommentsExtension,
  setFileCommentLayout,
  type FileCommentHandlers,
  type FileCommentRange,
} from "@/features/smith/project-file-comments-extension"

const code = {
  comment: "var(--code-comment)",
  constant: "var(--code-number)",
  keyword: "var(--code-keyword)",
  function: "var(--code-title)",
  string: "var(--code-string)",
  punctuation: "var(--code-meta)",
  link: "var(--code-title)",
}

const smithHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: code.comment,
  },
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
      tags.definitionKeyword,
      tags.modifier,
      tags.operator,
      tags.arithmeticOperator,
      tags.logicOperator,
      tags.bitwiseOperator,
      tags.compareOperator,
      tags.updateOperator,
      tags.definitionOperator,
      tags.typeOperator,
      tags.controlOperator,
      tags.punctuation,
      tags.function(tags.punctuation),
      tags.special(tags.brace),
      tags.unit,
    ],
    color: code.keyword,
  },
  {
    tag: [
      tags.string,
      tags.special(tags.string),
      tags.regexp,
      tags.escape,
      tags.character,
      tags.attributeValue,
      tags.tagName,
      tags.standard(tags.tagName),
      tags.monospace,
    ],
    color: code.string,
  },
  {
    tag: [
      tags.number,
      tags.integer,
      tags.float,
      tags.bool,
      tags.null,
      tags.atom,
      tags.self,
      tags.color,
      tags.constant(tags.name),
      tags.standard(tags.name),
      tags.definition(tags.variableName),
    ],
    color: code.constant,
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.function(tags.definition(tags.variableName)),
      tags.typeName,
      tags.definition(tags.typeName),
      tags.className,
      tags.definition(tags.className),
      tags.constant(tags.className),
      tags.namespace,
      tags.attributeName,
      tags.macroName,
    ],
    color: code.function,
  },
  { tag: tags.function(tags.derefOperator), color: code.function },
  { tag: tags.separator, color: code.punctuation },
  {
    tag: [
      tags.bracket,
      tags.paren,
      tags.brace,
      tags.squareBracket,
      tags.angleBracket,
      tags.derefOperator,
    ],
    color: "inherit",
  },
  { tag: [tags.strong, tags.heading], fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, color: code.link, textDecoration: "underline" },
  { tag: tags.url, color: code.link },
  { tag: tags.inserted, color: "var(--success)" },
  { tag: tags.deleted, color: "var(--danger)" },
  { tag: tags.changed, color: "var(--warning)" },
])

const javaScriptStyleTags = styleTags({
  "ParamList/VariableDefinition CatchClause/VariableDefinition ImportGroup/VariableDefinition ImportDeclaration/VariableDefinition":
    tags.variableName,
  "ParamList/ObjectPattern/PatternProperty/VariableDefinition ParamList/ArrayPattern/VariableDefinition":
    tags.variableName,
  "ImportDeclaration/Star": tags.atom,
  "CallExpression/super": tags.function(tags.variableName),
  "ClassDeclaration/VariableName": tags.className,
  '"?"': tags.operator,
  "MemberExpression/VariableName MemberExpression/MemberExpression/PropertyName":
    tags.standard(tags.variableName),
  'CallExpression/MemberExpression/"."': tags.function(tags.derefOperator),
  '";"': tags.bracket,
})

const yamlStyleTags = styleTags({
  '":"': tags.definitionOperator,
  '"-"': tags.bracket,
  BlockLiteralHeader: tags.keyword,
})

const cssStyleTags = styleTags({
  '";"': tags.bracket,
  Callee: tags.function(tags.variableName),
  'PseudoOp PseudoClassSelector/":"': tags.constant(tags.className),
  "ArgList/VariableName": tags.standard(tags.variableName),
  UniversalSelector: tags.tagName,
  "FeatureName FeatureQuery/ValueName": tags.variableName,
})

const PRIMITIVE_TYPES = new Set([
  "any",
  "bigint",
  "boolean",
  "never",
  "null",
  "number",
  "object",
  "string",
  "symbol",
  "undefined",
  "unknown",
  "void",
])
const ALL_CAPS_NAME = /^[A-Z][A-Z0-9_]*[A-Z0-9]$/
const constantMark = Decoration.mark({ class: "cm-smith-constant" })
const functionMark = Decoration.mark({ class: "cm-smith-function" })
const plainMark = Decoration.mark({ class: "cm-smith-plain" })
const keywordMark = Decoration.mark({ class: "cm-smith-keyword" })

type SyntaxNode = ReturnType<typeof syntaxTree>["topNode"]

function declarationMark(node: SyntaxNode) {
  if (node.parent?.name !== "VariableDeclaration") return undefined
  const value =
    node.nextSibling?.name === "Equals" ? node.nextSibling.nextSibling : null
  if (value?.name === "ArrowFunction" || value?.name === "FunctionExpression")
    return functionMark
  const keyword = node.parent.firstChild?.name
  return keyword === "let" || keyword === "var" ? plainMark : undefined
}

function shikiNameDecorations(view: EditorView) {
  const builder = new RangeSetBuilder<Decoration>()
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        const isType = node.name === "TypeName"
        if (
          !isType &&
          node.name !== "VariableName" &&
          node.name !== "VariableDefinition" &&
          node.name !== "PropertyName" &&
          node.name !== "PropertyDefinition"
        )
          return
        const text = view.state.sliceDoc(node.from, node.to)
        if (isType ? PRIMITIVE_TYPES.has(text) : ALL_CAPS_NAME.test(text)) {
          builder.add(node.from, node.to, constantMark)
          return
        }
        const mark =
          node.name === "VariableDefinition"
            ? declarationMark(node.node)
            : node.name === "PropertyDefinition" && text === "constructor"
              ? keywordMark
              : undefined
        if (mark) builder.add(node.from, node.to, mark)
      },
    })
  }
  return builder.finish()
}

const shikiNamePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = shikiNameDecorations(view)
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      )
        this.decorations = shikiNameDecorations(update.view)
    }
  },
  { decorations: (plugin) => plugin.decorations }
)

const JAVASCRIPT_LANGUAGE_NAMES = new Set([
  "JavaScript",
  "TypeScript",
  "JSX",
  "TSX",
])

function withSmithStyleTags(
  description: LanguageDescription,
  support: LanguageSupport
): Extension {
  if (!(support.language instanceof LRLanguage)) return support
  if (JAVASCRIPT_LANGUAGE_NAMES.has(description.name))
    return [
      new LanguageSupport(
        support.language.configure({ props: [javaScriptStyleTags] }),
        support.support
      ),
      shikiNamePlugin,
    ]
  const props =
    description.name === "YAML"
      ? yamlStyleTags
      : description.name === "CSS"
        ? cssStyleTags
        : undefined
  if (!props) return support
  return new LanguageSupport(
    support.language.configure({ props: [props] }),
    support.support
  )
}

const jsonHighlightStyle = HighlightStyle.define(
  [{ tag: tags.propertyName, color: code.keyword }],
  { scope: jsonLanguage }
)

const yamlHighlightStyle = HighlightStyle.define(
  [
    { tag: tags.propertyName, color: code.keyword },
    { tag: tags.content, color: code.string },
  ],
  { scope: yamlLanguage }
)

const cssHighlightStyle = HighlightStyle.define(
  [{ tag: tags.propertyName, color: code.constant }],
  { scope: cssLanguage }
)

const smithEditorTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--code-fg)",
    backgroundColor: "var(--background)",
    fontSize: "13px",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.25rem",
  },
  ".cm-content": {
    padding: "1rem 0 calc(1rem + var(--pane-safe-bottom, 0px))",
    caretColor: "var(--foreground)",
  },
  ".cm-line": { padding: "0 1rem 0 0.5rem" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "var(--code-selection)" },
  ".cm-gutters": {
    backgroundColor: "var(--background)",
    color: "var(--muted-foreground)",
    borderRight:
      "1px solid color-mix(in oklab, var(--border) 70%, transparent)",
  },
  ".cm-content .cm-smith-constant, .cm-content .cm-smith-constant *": {
    color: code.constant,
  },
  ".cm-content .cm-smith-function, .cm-content .cm-smith-function *": {
    color: code.function,
  },
  ".cm-content .cm-smith-plain, .cm-content .cm-smith-plain *": {
    color: "var(--code-fg)",
  },
  ".cm-content .cm-smith-keyword, .cm-content .cm-smith-keyword *": {
    color: code.keyword,
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in oklab, var(--muted) 50%, transparent)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in oklab, var(--muted) 50%, transparent)",
    color: "var(--foreground)",
  },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--muted)",
    borderColor: "var(--border)",
    color: "var(--muted-foreground)",
  },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: "color-mix(in oklab, var(--primary) 20%, transparent)",
  },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in oklab, var(--warning) 30%, transparent)",
  },
  ".cm-panels": {
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
  },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--border)" },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in oklab, var(--warning) 65%, transparent)",
  },
  ".cm-panels.cm-panels-top": {
    borderBottom:
      "1px solid color-mix(in oklab, var(--border) 70%, transparent)",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
  },
})

const setRevealLines = StateEffect.define<{
  start: number
  end: number
} | null>()
const revealLineMark = Decoration.line({ class: "cm-smith-reveal-line" })

const revealLinesField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (!effect.is(setRevealLines)) continue
      if (!effect.value) {
        next = Decoration.none
        continue
      }
      const builder = new RangeSetBuilder<Decoration>()
      const doc = transaction.state.doc
      for (let line = effect.value.start; line <= effect.value.end; line += 1)
        builder.add(doc.line(line).from, doc.line(line).from, revealLineMark)
      next = builder.finish()
    }
    if (transaction.isUserEvent("select.pointer")) next = Decoration.none
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

const revealLinesTheme = EditorView.theme({
  ".cm-line.cm-smith-reveal-line:not(.cm-smith-commented-line)": {
    backgroundColor: "color-mix(in oklab, var(--warning) 18%, transparent)",
  },
})

function fileNameFromPath(path: string) {
  return path.split("/").filter(Boolean).at(-1) || path
}

const readOnlyExtensions = (readOnly: boolean) => [
  EditorState.readOnly.of(readOnly),
  readOnly
    ? EditorView.theme({
        ".cm-activeLine, .cm-activeLineGutter": {
          backgroundColor: "transparent",
        },
      })
    : [],
]

export type ProjectFileEditorComment = FileCommentRange & {
  id: string
  text: string
}

export type ProjectFileEditorProps = {
  path: string
  doc: string
  docVersion: string
  readOnly: boolean
  onChange: (doc: string) => void
  onSave: () => void
  comments: Array<ProjectFileEditorComment>
  canComment: boolean
  commentDisabledReason?: string
  onAddComment?: (
    range: FileCommentRange,
    text: string,
    snippet: string
  ) => void
  onRemoveComment?: (id: string) => void
  reveal?: FileReveal
  onRevealShown?: (nonce: number) => void
  findAsked: boolean
  onFindShown: () => void
}

function createCommentContainers() {
  const elements = new Map<string, HTMLElement>()
  return {
    get(key: string) {
      let element = elements.get(key)
      if (!element) {
        element = document.createElement("div")
        element.className = "cm-smith-comment-block"
        elements.set(key, element)
      }
      return element
    },
    keep(keys: Set<string>) {
      for (const key of elements.keys())
        if (!keys.has(key)) elements.delete(key)
    },
  }
}

function commentTitle(path: string, range: FileCommentRange) {
  return `Comment on ${formatComposerFileLineCommentReference({ path, ...range })}`
}

export default function ProjectFileEditor({
  path,
  doc,
  docVersion,
  readOnly,
  onChange,
  onSave,
  comments,
  canComment,
  commentDisabledReason,
  onAddComment,
  onRemoveComment,
  reveal,
  onRevealShown,
  findAsked,
  onFindShown,
}: ProjectFileEditorProps) {
  const [find, setFind] = React.useState<FileFind | null>(null)
  const [pendingComment, setPendingComment] =
    React.useState<FileCommentRange | null>(null)
  const commentHandlers = useLatestRef<FileCommentHandlers>({
    start: (range) => {
      if (onAddComment) setPendingComment(range)
    },
  })
  const [commentContainers] = React.useState(createCommentContainers)
  const pendingKey = pendingComment
    ? `pending:${pendingComment.startLine}-${pendingComment.endLine}`
    : ""
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const viewRef = React.useRef<EditorView | null>(null)
  const [languageCompartment] = React.useState(() => new Compartment())
  const [readOnlyCompartment] = React.useState(() => new Compartment())
  const readOnlyRef = React.useRef(readOnly)
  const callbacks = useLatestRef({ onChange, onSave })
  const docRef = useLatestRef(doc)

  React.useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const view = new EditorView({
      parent: container,
      state: EditorState.create({
        doc: docRef.current,
        extensions: [
          basicSetup,
          fileFindExtension(setFind),
          keymap.of([
            indentWithTab,
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                callbacks.current.onSave()
                return true
              },
            },
          ]),
          languageCompartment.of([]),
          readOnlyCompartment.of(readOnlyExtensions(readOnlyRef.current)),
          syntaxHighlighting(jsonHighlightStyle),
          syntaxHighlighting(yamlHighlightStyle),
          syntaxHighlighting(cssHighlightStyle),
          syntaxHighlighting(smithHighlightStyle),
          smithEditorTheme,
          EditorView.lineWrapping,
          fileCommentsExtension(commentHandlers),
          revealLinesField,
          revealLinesTheme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged)
              callbacks.current.onChange(update.state.doc.toString())
          }),
        ],
      }),
    })
    viewRef.current = view
    if (!readOnlyRef.current) view.focus()
    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [
    callbacks,
    commentHandlers,
    docRef,
    languageCompartment,
    readOnlyCompartment,
  ])

  React.useEffect(() => {
    let cancelled = false
    const description = LanguageDescription.matchFilename(
      languages,
      fileNameFromPath(path)
    )
    if (!description) {
      viewRef.current?.dispatch({
        effects: languageCompartment.reconfigure([]),
      })
      return
    }
    void description.load().then((support) => {
      if (cancelled) return
      viewRef.current?.dispatch({
        effects: languageCompartment.reconfigure(
          withSmithStyleTags(description, support)
        ),
      })
    })
    return () => {
      cancelled = true
    }
  }, [languageCompartment, path])

  React.useEffect(() => {
    if (readOnlyRef.current === readOnly) return
    readOnlyRef.current = readOnly
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: readOnlyCompartment.reconfigure(readOnlyExtensions(readOnly)),
    })
    if (!readOnly) view.focus()
  }, [readOnly, readOnlyCompartment])

  const appliedVersion = React.useRef(docVersion)
  React.useEffect(() => {
    if (appliedVersion.current === docVersion) return
    appliedVersion.current = docVersion
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === docRef.current) return
    view.dispatch({
      changes: { from: 0, to: current.length, insert: docRef.current },
      annotations: Transaction.addToHistory.of(false),
    })
  }, [docVersion])

  const showFind = React.useEffectEvent(() => {
    const view = viewRef.current
    if (!view) return
    openSearchPanel(view)
    onFindShown()
  })
  React.useEffect(() => {
    if (findAsked) showFind()
  }, [findAsked])

  const onRevealShownRef = useLatestRef(onRevealShown)
  React.useEffect(() => {
    if (!reveal) return
    const frame = window.requestAnimationFrame(() => {
      const view = viewRef.current
      if (!view) return
      const doc = view.state.doc
      const start = Math.min(Math.max(1, reveal.line), doc.lines)
      const end = Math.min(Math.max(start, reveal.endLine ?? start), doc.lines)
      view.dispatch({
        effects: [
          setRevealLines.of({ start, end }),
          EditorView.scrollIntoView(doc.line(start).from, {
            y: end - start > 10 ? "start" : "center",
            yMargin: 48,
          }),
        ],
      })
      onRevealShownRef.current?.(reveal.nonce)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [onRevealShownRef, reveal])

  const commentsOn = canComment && Boolean(onAddComment)
  React.useEffect(() => {
    if (!commentsOn) setPendingComment(null)
  }, [commentsOn])

  React.useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: setFileCommentLayout.of({
        canComment: commentsOn,
        disabledReason: commentDisabledReason,
        notes: comments.map((comment) => ({
          startLine: comment.startLine,
          endLine: comment.endLine,
          container: commentContainers.get(comment.id),
        })),
        pending: pendingComment
          ? { ...pendingComment, container: commentContainers.get(pendingKey) }
          : null,
      }),
    })
    commentContainers.keep(
      new Set([...comments.map((comment) => comment.id), pendingKey])
    )
  }, [
    commentContainers,
    comments,
    commentsOn,
    commentDisabledReason,
    pendingComment,
    pendingKey,
  ])

  const submitComment = (text: string) => {
    const view = viewRef.current
    if (!view || !pendingComment) return
    const doc = view.state.doc
    const start = Math.min(Math.max(1, pendingComment.startLine), doc.lines)
    const end = Math.min(Math.max(start, pendingComment.endLine), doc.lines)
    const lines: Array<string> = []
    for (let line = start; line <= end; line += 1)
      lines.push(doc.line(line).text)
    onAddComment?.(
      { startLine: start, endLine: end },
      text,
      fileLineCommentSnippet(lines)
    )
    setPendingComment(null)
    view.dispatch({ selection: { anchor: view.state.selection.main.head } })
  }

  return (
    <>
      <div ref={containerRef} className="h-full min-h-0 overflow-hidden" />
      {find ? createPortal(<FileFindBar find={find} />, find.dom) : null}
      {pendingComment
        ? createPortal(
            <LineCommentForm
              key={pendingKey}
              title={commentTitle(path, pendingComment)}
              onCancel={() => setPendingComment(null)}
              onSubmit={submitComment}
            />,
            commentContainers.get(pendingKey),
            pendingKey
          )
        : null}
      {comments.map((comment) =>
        createPortal(
          <LineCommentNote
            text={comment.text}
            onRemove={
              onRemoveComment ? () => onRemoveComment(comment.id) : undefined
            }
          />,
          commentContainers.get(comment.id),
          comment.id
        )
      )}
    </>
  )
}
