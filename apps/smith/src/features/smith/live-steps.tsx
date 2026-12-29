import * as React from "react"

/**
 * One spinner shows that the agent works: that of the row of steps, or the
 * one at the end of the conversation while no such row works. The row of
 * steps tells it here, before the paint, so the two never show together.
 */
const SetLiveStepsContext = React.createContext<(live: boolean) => void>(
  () => {}
)

const LiveStepsContext = React.createContext(false)

/** Around the last messages and the working row after them. */
export function LiveStepsScope({ children }: { children: React.ReactNode }) {
  const [live, setLive] = React.useState(false)
  return (
    <SetLiveStepsContext value={setLive}>
      <LiveStepsContext value={live}>{children}</LiveStepsContext>
    </SetLiveStepsContext>
  )
}

export function useHasLiveSteps() {
  return React.useContext(LiveStepsContext)
}

export function useReportLiveSteps(live: boolean) {
  const setLive = React.useContext(SetLiveStepsContext)
  React.useLayoutEffect(() => {
    if (!live) return
    setLive(true)
    return () => setLive(false)
  }, [live, setLive])
}
