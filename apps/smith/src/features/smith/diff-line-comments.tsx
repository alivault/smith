/**
 * The comments on the lines of a diff: the saved ones and the open form, the
 * same in Changes and in a commit diff.
 */
import type { AnnotationSide, DiffLineAnnotation } from "@pierre/diffs"

import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import { useFileLineComments } from "@/features/smith/file-line-comments"
import { LineCommentForm } from "@/features/smith/line-comment-form"
import { LineCommentNote } from "@/features/smith/line-comment-note"
import { useShownWhenAsked } from "@/features/smith/line-comment-reveal"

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

function SavedLineComment({ comment }: { comment: ComposerDiffLineComment }) {
  const ref = useShownWhenAsked(comment.id)
  // The shell removes a comment by its ID, on a file or on a diff.
  const remove = useFileLineComments()?.remove
  return (
    <LineCommentNote
      ref={ref}
      text={comment.text}
      onRemove={remove ? () => remove(comment.id) : undefined}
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

  return <SavedLineComment comment={comment as ComposerDiffLineComment} />
}
