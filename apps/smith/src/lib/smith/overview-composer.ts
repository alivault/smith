export type OverviewPoint = { x: number; y: number }

export type OverviewLaunch = {
  machineId: string
  project: string
  title: string
  agentId?: string
}

export type OverviewComposerState = {
  isOpen: boolean
  opening: number
  corner?: OverviewPoint
  project?: string
  launch?: OverviewLaunch
}

const CLOSED: OverviewComposerState = { isOpen: false, opening: 0 }

let isShown = false
let aimedCorner: OverviewPoint | undefined
let state = CLOSED
const listeners = new Set<() => void>()

function change(next: OverviewComposerState) {
  state = next
  for (const listener of listeners) listener()
}

export const overviewComposer = {
  isOverviewShown: () => isShown,
  state: () => state,
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  showOverview() {
    isShown = true
    return () => {
      isShown = false
      aimedCorner = undefined
      change(CLOSED)
    }
  },
  aim(corner: OverviewPoint | undefined) {
    aimedCorner = corner
  },
  open(project: string | undefined) {
    const corner = aimedCorner
    aimedCorner = undefined
    if (!isShown) return
    if (state.isOpen) change({ ...state, project })
    else change({ isOpen: true, opening: state.opening + 1, corner, project })
  },
  noteDraftsChanged() {
    change({ ...state })
  },
  setProject(project: string | undefined) {
    if (state.isOpen && state.project !== project) change({ ...state, project })
  },
  close() {
    if (state.isOpen) change({ isOpen: false, opening: state.opening })
  },
  launch(launch: OverviewLaunch) {
    change({ ...state, isOpen: false, launch })
  },
  setLaunchedAgent(machineId: string, agentId: string) {
    const { launch } = state
    if (launch && !launch.agentId && launch.machineId === machineId)
      change({ ...state, launch: { ...launch, agentId } })
  },
  endLaunch(launch: OverviewLaunch | undefined) {
    if (launch && state.launch === launch)
      change({ ...state, launch: undefined })
  },
  returnLaunch() {
    const { launch } = state
    if (launch) change({ ...state, isOpen: true, launch: undefined })
  },
}
