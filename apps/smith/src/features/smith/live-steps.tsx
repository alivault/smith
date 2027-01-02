import * as React from "react"

const SetLiveStepsContext = React.createContext<(live: boolean) => void>(
  () => {}
)

const LiveStepsContext = React.createContext(false)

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
