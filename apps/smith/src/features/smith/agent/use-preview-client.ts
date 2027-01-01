import * as React from "react"

import {
  fetchPreviewClient,
  previewClientAnswer,
  type PreviewClient,
} from "@/features/smith/agent/preview-client"

export function usePreviewClient() {
  const [client, setClient] = React.useState<PreviewClient | undefined>(
    previewClientAnswer
  )
  React.useEffect(() => {
    let current = true
    void fetchPreviewClient().then((value) => {
      if (current) setClient(value)
    })
    return () => {
      current = false
    }
  }, [])
  return client
}
