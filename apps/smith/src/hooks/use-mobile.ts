import { useShellLayout } from "@/hooks/use-shell-layout"

export function useIsMobile() {
  return useShellLayout((layout) => layout.compact)
}
