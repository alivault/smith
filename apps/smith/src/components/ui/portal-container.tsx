import * as React from "react"

const PortalContainerContext = React.createContext<HTMLElement | null>(null)

export const PortalContainerProvider = PortalContainerContext

export function usePortalContainer() {
  return React.useContext(PortalContainerContext) ?? undefined
}
