import { formatFolderName } from "@/features/smith/app-shell-common"
import { ProjectIcon } from "@/features/smith/project-icon"
import { projectHue } from "@/features/smith/sidebar-strip-model"
import { useMachineId } from "@/lib/smith/machine-context"

/**
 * The line in the middle of a conversation without messages. It names the
 * project where the agent will work. Its box takes the free space; a box that
 * is too low, as above the keyboard of a phone, stays empty.
 */
export function NewAgentGreeting({ project }: { project: string }) {
  const machineId = useMachineId()
  const name = formatFolderName(project)
  return (
    <div
      data-new-agent-greeting=""
      className="[container-type:size] size-full min-h-0 min-w-0"
    >
      <div className="flex size-full flex-col items-center justify-center gap-4 px-4 text-center [@container(max-height:7.5rem)]:hidden">
        {name ? (
          <ProjectIcon
            // The icon of another project must not stay while the new one loads.
            key={project}
            project={project}
            letterHue={projectHue(machineId, project)}
            className="size-10 rounded-[9px] text-xl"
          />
        ) : null}
        <h2 className="max-w-md font-heading text-xl font-medium tracking-tight text-balance wrap-anywhere">
          {name ? `What’s next for ${name}?` : "What’s next?"}
        </h2>
      </div>
    </div>
  )
}
