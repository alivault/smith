import * as React from "react"

import { Spinner } from "@/components/ui/spinner"
import { useLatestRef } from "@/features/smith/app-shell-common"
import { loadModel, type ModelSource } from "@/features/smith/model-loader"
import {
  createModelViewer,
  disposeObject,
  type ModelViewer,
} from "@/features/smith/model-viewer"

export type ProjectFileModelHandle = { resetView: () => void }

type ModelState =
  | { type: "loading" }
  | { type: "shown" }
  | { type: "error"; message: string }

function startViewer(container: HTMLElement, onContextLost: () => void) {
  try {
    return createModelViewer(container, onContextLost)
  } catch {
    return undefined
  }
}

export default function ProjectFileModel({
  ref,
  active,
  name,
  source,
}: {
  ref?: React.Ref<ProjectFileModelHandle>
  active: boolean
  name: string
  source: ModelSource
}) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const viewerRef = React.useRef<ModelViewer | undefined>(undefined)
  const sourceRef = useLatestRef(source)
  const [state, setState] = React.useState<ModelState>({ type: "loading" })
  const [isLost, setIsLost] = React.useState(false)
  const [viewerCount, setViewerCount] = React.useState(0)

  React.useImperativeHandle(
    ref,
    () => ({ resetView: () => viewerRef.current?.resetView() }),
    []
  )

  if (isLost && active) {
    setIsLost(false)
    setViewerCount(viewerCount + 1)
  }

  React.useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const viewer = startViewer(container, () => setIsLost(true))
    viewerRef.current = viewer
    return () => {
      viewerRef.current = undefined
      viewer?.dispose()
    }
  }, [viewerCount])

  React.useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) {
      setState({ type: "error", message: "This browser cannot draw in 3D." })
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const load = async () => {
      const model = await loadModel(sourceRef.current, signal, () => {
        if (!signal.aborted) viewer.draw()
      })
      if (signal.aborted) {
        disposeObject(model)
        return
      }
      setState(
        viewer.show(model)
          ? { type: "shown" }
          : { type: "error", message: "This file has no 3D model in it." }
      )
    }
    load().catch((error: unknown) => {
      if (signal.aborted) return
      console.warn(`Could not show ${name}`, error)
      setState({
        type: "error",
        message: "Smith cannot read this 3D file.",
      })
    })
    return () => controller.abort()
  }, [name, source.url, sourceRef, viewerCount])

  return (
    <div className="relative h-full min-h-0 overflow-hidden bg-muted/30">
      <div
        ref={containerRef}
        role="img"
        aria-label={`3D model ${name}`}
        className={state.type === "shown" ? "size-full" : "invisible size-full"}
      />
      {state.type === "shown" ? null : (
        <div className="absolute inset-0 flex items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
          {state.type === "loading" ? (
            <>
              <Spinner /> Loading model…
            </>
          ) : (
            state.message
          )}
        </div>
      )}
    </div>
  )
}
