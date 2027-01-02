import { formatFolderName } from "@/features/smith/app-shell-common"
import { ProjectIcon } from "@/features/smith/project-icon"
import { isNoProject } from "@/lib/smith/no-project"

export function greetingOf(project: string) {
  if (isNoProject(project)) return "What can I help you with?"
  const name = formatFolderName(project)
  return name ? `What’s next for ${name}?` : "What’s next?"
}

export function NewAgentGreeting({ project }: { project: string }) {
  return (
    <div
      data-new-agent-greeting=""
      className="[container-type:size] size-full min-h-0 min-w-0"
    >
      <div className="flex size-full flex-col items-center justify-center gap-4 px-4 text-center [@container(max-height:7.5rem)]:hidden">
        {project && !isNoProject(project) ? (
          <ProjectIcon
            key={project}
            project={project}
            className="size-10 rounded-[9px]"
          />
        ) : null}
        <h2 className="max-w-md font-heading text-xl font-medium tracking-tight text-balance wrap-anywhere">
          {greetingOf(project)}
        </h2>
      </div>
    </div>
  )
}
