import { formatFolderName } from "@/features/smith/app-shell-common"
import { ProjectIcon } from "@/features/smith/project-icon"

export function NewAgentGreeting({ project }: { project: string }) {
  const name = formatFolderName(project)
  return (
    <div
      data-new-agent-greeting=""
      className="[container-type:size] size-full min-h-0 min-w-0"
    >
      <div className="flex size-full flex-col items-center justify-center gap-4 px-4 text-center [@container(max-height:7.5rem)]:hidden">
        {name ? (
          <ProjectIcon
            key={project}
            project={project}
            className="size-10 rounded-[9px]"
          />
        ) : null}
        <h2 className="max-w-md font-heading text-xl font-medium tracking-tight text-balance wrap-anywhere">
          {name ? `What’s next for ${name}?` : "What’s next?"}
        </h2>
      </div>
    </div>
  )
}
