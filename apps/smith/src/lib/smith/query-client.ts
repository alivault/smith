import { QueryClient } from "@tanstack/react-query"

export function createSmithQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        refetchOnWindowFocus: true,
      },
    },
  })
}

const machineQueryClients = new Map<string, QueryClient>()

export function queryClientForMachine(machineId: string) {
  let client = machineQueryClients.get(machineId)
  if (!client) {
    client = createSmithQueryClient()
    machineQueryClients.set(machineId, client)
  }
  return client
}
