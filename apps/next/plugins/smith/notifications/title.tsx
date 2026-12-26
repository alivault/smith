import type { WorkspaceId } from "@earendil-works/pi-roam/v1"
import {
  useLocate,
  useNames,
  usePageView,
} from "@earendil-works/pi-roam/v1/web"
import { useEffect } from "react"

/**
 * The page's title: the agent or project it shows. The browser's history, its
 * Back menu and its tabs tell the pages apart by nothing else.
 */
export function DocumentTitle() {
  const page = usePageView()
  const shown = page.kind === "app" ? page.target?.workspace : undefined
  return shown ? <Of key={shown} workspace={shown} /> : <Title of="Smith" />
}

function Of({ workspace }: { workspace: WorkspaceId }) {
  const located = useLocate({ kind: "workspace", workspace })
  const names = useNames()
  // Until the name is there, "Smith": this entry must not keep the last one's.
  return (
    <Title
      of={
        located.kind === "ready" && located.placement === "workspace"
          ? names.place(located.row.kind, located.row.name)
          : "Smith"
      }
    />
  )
}

function Title({ of }: { of: string }) {
  useEffect(() => {
    document.title = of
  }, [of])
  return null
}
