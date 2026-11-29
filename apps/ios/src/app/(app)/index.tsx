import { Redirect } from "expo-router"

import { useServer } from "@/lib/server"

/** Open the agents when a server is saved, else the server screen. */
export default function Index() {
  const { loaded, server } = useServer()
  if (!loaded) return null
  return <Redirect href={server ? "/agents" : "/connect"} />
}
