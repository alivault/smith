import type * as React from "react"
import { BugIcon, MapIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { formatFolderName } from "@/features/smith/app-shell-common"
import { ProjectIcon } from "@/features/smith/project-icon"
import { useIsMobile } from "@/hooks/use-mobile"

const SUGGESTIONS = [
  {
    label: "Look around the project",
    icon: MapIcon,
    text: "Look around the project. Tell me what it does, how it is built and what state it is in.",
  },
  {
    label: "Find something to fix",
    icon: BugIcon,
    text: "Find something to fix in this project. Show me the best candidates before you change anything.",
  },
]

export function ProjectStart({
  project,
  onSuggest,
  onStartOther,
  children,
}: {
  project: string
  onSuggest: (text: string) => void
  onStartOther: () => void
  children: React.ReactNode
}) {
  const size = useIsMobile() ? "default" : "sm"
  return (
    <div
      data-project-start=""
      className="m-auto flex w-full max-w-160 flex-col items-center"
    >
      <ProjectIcon
        key={project}
        project={project}
        className="size-16 rounded-[14px]"
      />
      <h2 className="mt-5 text-center font-heading text-2xl font-semibold tracking-tight text-balance wrap-anywhere">
        One agent runs {formatFolderName(project)}
      </h2>
      <p className="mt-3 max-w-96 text-center text-sm leading-relaxed text-pretty text-muted-foreground">
        Bring ideas, bugs and questions here. It gives work to subagents, checks
        it, and tells you when it’s done.
      </p>
      <div className="mt-6 w-full">{children}</div>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {SUGGESTIONS.map(({ label, icon: Icon, text }) => (
          <Button
            key={label}
            variant="outline"
            size={size}
            onClick={() => onSuggest(text)}
          >
            <Icon />
            {label}
          </Button>
        ))}
      </div>
      <p className="mt-6 text-sm text-muted-foreground">
        Only a quick question?{" "}
        <Button
          variant="link"
          className="h-auto p-0 text-sm font-normal text-foreground"
          onClick={onStartOther}
        >
          Start another agent
        </Button>
      </p>
    </div>
  )
}
