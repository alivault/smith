import * as React from "react"

export type ShownProject = {
  project: string
  isStart: boolean
  isMain: boolean
  canBecomeMain: boolean
  hasMain: boolean
  hasAgents: boolean
}

export const NO_SHOWN_PROJECT: ShownProject = {
  project: "",
  isStart: false,
  isMain: false,
  canBecomeMain: false,
  hasMain: false,
  hasAgents: false,
}

export const ShownProjectContext =
  React.createContext<ShownProject>(NO_SHOWN_PROJECT)
