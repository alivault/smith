import { MessageSquareIcon } from "lucide-react"

import { TitleTooltip } from "@/components/ui/tooltip"
import {
  isComposerFileLineComment,
  type ComposerLineComment,
} from "@/features/smith/app-shell-composer-state"
import {
  composerLineCommentPlace,
  formatComposerLineCommentReference,
} from "@/features/smith/composer-utils"
import {
  openFileInViewer,
  useExistingFile,
  useFileLinkScope,
} from "@/features/smith/file-links"

/**
 * The comments on files and diffs in a sent message, as the composer showed
 * them, but with their full text. A click opens the file at the lines.
 */
export function SentLineComments({
  comments,
}: {
  comments: Array<ComposerLineComment>
}) {
  return (
    <div
      data-sent-comments
      className="-mx-2.5 my-0.5 divide-y divide-primary-foreground/20 overflow-clip rounded-[14px] bg-primary-foreground/12 text-sm/[inherit] corner-round"
    >
      {comments.map((comment) => (
        <SentLineComment key={comment.id} comment={comment} />
      ))}
    </div>
  )
}

const ROW_CLASS = "flex w-full items-start gap-2 px-2.5 py-1.5 text-left"

function SentLineComment({ comment }: { comment: ComposerLineComment }) {
  const scope = useFileLinkScope()
  const file = useExistingFile(scope, comment.path)
  const place = composerLineCommentPlace(comment)
  const lines = isComposerFileLineComment(comment)
    ? { line: comment.startLine, endLine: comment.endLine }
    : { line: comment.lineNumber }
  const content = (
    <>
      <span className="flex h-[1lh] shrink-0 items-center">
        <MessageSquareIcon className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
        {/* The next lines of a long comment go below the place. */}
        <span className="float-right ml-4 flex max-w-full gap-1 whitespace-nowrap text-primary-foreground/80">
          <span className="truncate">{place.file}</span>
          <span className="shrink-0 tabular-nums">{place.lines}</span>
        </span>
        {comment.text}
      </span>
    </>
  )
  // The place of a file that is gone is text only.
  if (!scope || !file) return <div className={ROW_CLASS}>{content}</div>
  return (
    <TitleTooltip title={formatComposerLineCommentReference(comment)}>
      <button
        type="button"
        className={`${ROW_CLASS} cursor-pointer transition-colors hover:bg-primary-foreground/10 focus-visible:bg-primary-foreground/10 focus-visible:outline-none`}
        onClick={(event) =>
          openFileInViewer(
            scope,
            { path: file, ...lines },
            { pin: event.metaKey || event.ctrlKey }
          )
        }
      >
        {content}
      </button>
    </TitleTooltip>
  )
}
