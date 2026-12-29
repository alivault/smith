/**
 * The comments on the lines of a diff: the saved ones and the open form, the
 * same in Changes and in a commit diff.
 */
import type { AnnotationSide, DiffLineAnnotation } from "@pierre/diffs"

import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import { LineCommentForm } from "@/features/smith/line-comment-form"

export type DiffLineCommentTarget = Omit<
  ComposerDiffLineComment,
  "cwd" | "id" | "kind" | "text"
>

export type PendingDiffLineComment = DiffLineCommentTarget & {
  kind: "pending"
  onCancel: () => void
  onSubmit: (text: string) => void
}

export type DiffLineCommentMetadata =
  | ComposerDiffLineComment
  | PendingDiffLineComment

function commentSideLabel(side: AnnotationSide) {
  return side === "deletions" ? "old" : "new"
}

export function diffLineCommentAnnotations({
  comments,
  pendingComment,
}: {
  comments: Array<ComposerDiffLineComment>
  pendingComment?: PendingDiffLineComment | null
}): Array<DiffLineAnnotation<DiffLineCommentMetadata>> {
  const annotations: Array<DiffLineAnnotation<DiffLineCommentMetadata>> =
    comments.map((comment) => ({
      lineNumber: comment.lineNumber,
      metadata: comment,
      side: comment.side,
    }))

  if (pendingComment) {
    annotations.push({
      lineNumber: pendingComment.lineNumber,
      metadata: pendingComment,
      side: pendingComment.side,
    })
  }

  return annotations
}

function PendingLineComment({ comment }: { comment: PendingDiffLineComment }) {
  return (
    <LineCommentForm
      title={`Comment on ${comment.path}:L${comment.lineNumber} (${commentSideLabel(comment.side)})`}
      onCancel={comment.onCancel}
      onSubmit={comment.onSubmit}
    />
  )
}

export function DiffLineCommentView({
  annotation,
}: {
  annotation: DiffLineAnnotation<DiffLineCommentMetadata>
}) {
  const comment = annotation.metadata
  if (!comment) return null

  if ((comment as PendingDiffLineComment).kind === "pending") {
    return <PendingLineComment comment={comment as PendingDiffLineComment} />
  }

  const savedComment = comment as ComposerDiffLineComment

  return (
    <div className="my-1 ml-2 inline-flex max-w-[min(32rem,calc(100vw_-_5rem),90%)] items-center gap-1 rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-200">
      <span className="shrink-0">💬</span>
      <span className="truncate">{savedComment.text}</span>
    </div>
  )
}
