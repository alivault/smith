export type TraceStatus = "running" | "error" | undefined

export function traceStatus(running: boolean, isError: boolean): TraceStatus {
  return running ? "running" : isError ? "error" : undefined
}
