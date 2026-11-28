/**
 * The saved server and this install's viewer contexts. The server keeps a
 * viewer context per tab (its selected agent); the app uses one for the
 * agent list and one for the open conversation.
 */
import * as SecureStore from "expo-secure-store"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"

const SERVER_KEY = "smith.server"
const INSTALL_KEY = "smith.install"

type ServerState = {
  loaded: boolean
  server: string
  installId: string
  setServer: (url: string) => Promise<void>
}

const ServerContext = createContext<ServerState | undefined>(undefined)

function randomId() {
  return Math.random().toString(36).slice(2, 10)
}

export function ServerProvider({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState(false)
  const [server, setServerState] = useState("")
  const [installId, setInstallId] = useState("")

  useEffect(() => {
    void (async () => {
      const [saved, install] = await Promise.all([
        SecureStore.getItemAsync(SERVER_KEY).catch(() => null),
        SecureStore.getItemAsync(INSTALL_KEY).catch(() => null),
      ])
      let id = install
      if (!id) {
        id = randomId()
        await SecureStore.setItemAsync(INSTALL_KEY, id).catch(() => undefined)
      }
      setInstallId(id)
      setServerState(saved ?? "")
      setLoaded(true)
    })()
  }, [])

  const setServer = useCallback(async (url: string) => {
    if (url) await SecureStore.setItemAsync(SERVER_KEY, url)
    else await SecureStore.deleteItemAsync(SERVER_KEY)
    setServerState(url)
  }, [])

  const value = useMemo(
    () => ({ loaded, server, installId, setServer }),
    [loaded, server, installId, setServer]
  )
  return (
    <ServerContext.Provider value={value}>{children}</ServerContext.Provider>
  )
}

export function useServer() {
  const value = useContext(ServerContext)
  if (!value) throw new Error("useServer needs a ServerProvider")
  return value
}

/**
 * The viewer context IDs of this install. Each open conversation has its
 * own context: the server's stream follows the context's selected agent,
 * also when a tree jump replaces the agent with a new one.
 */
export function contextIds(installId: string) {
  return {
    list: `ios-${installId}-list`,
    chat: `ios-${installId}-chat`,
  }
}

export function agentContext(installId: string, agentPath: string) {
  return `ios-${installId}-${agentPath.replace(/^smith:/, "")}`
}
