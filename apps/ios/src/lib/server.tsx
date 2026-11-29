/**
 * The saved server (the hub), the machine that the app shows, and this
 * install's viewer contexts. The server keeps a viewer context per tab (its
 * selected agent); the app uses one for the agent list and one for each
 * open conversation.
 *
 * Machines: a hub proxies the API of its other machines under
 * `/m/<machineId>/api/...` and `/m/<machineId>/events`, WebSockets too
 * (`server/src/machines/proxy.ts`). So `server` is the base URL of the
 * shown machine, and every screen works on it with no other change. Hub
 * routes (`/api/machines...`) use `hub`.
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
const MACHINE_KEY = "smith.machine"

/** The hub's own machine (`LOCAL_MACHINE_ID` on the server). */
export const LOCAL_MACHINE = "local"

/** The base URL of a machine of the hub. */
export function machineBase(hub: string, machineId: string) {
  return machineId === LOCAL_MACHINE
    ? hub
    : `${hub}/m/${encodeURIComponent(machineId)}`
}

type ServerState = {
  loaded: boolean
  /** The base URL of the shown machine. */
  server: string
  /** The saved server address. */
  hub: string
  machineId: string
  installId: string
  /** Save a new hub; the app then shows its own machine. */
  setServer: (url: string) => Promise<void>
  setMachine: (id: string) => Promise<void>
}

const ServerContext = createContext<ServerState | undefined>(undefined)

function randomId() {
  return Math.random().toString(36).slice(2, 10)
}

export function ServerProvider({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState(false)
  const [hub, setHub] = useState("")
  const [machineId, setMachineId] = useState(LOCAL_MACHINE)
  const [installId, setInstallId] = useState("")

  useEffect(() => {
    void (async () => {
      const [saved, install, machine] = await Promise.all([
        SecureStore.getItemAsync(SERVER_KEY).catch(() => null),
        SecureStore.getItemAsync(INSTALL_KEY).catch(() => null),
        SecureStore.getItemAsync(MACHINE_KEY).catch(() => null),
      ])
      let id = install
      if (!id) {
        id = randomId()
        await SecureStore.setItemAsync(INSTALL_KEY, id).catch(() => undefined)
      }
      setInstallId(id)
      setHub(saved ?? "")
      setMachineId(machine || LOCAL_MACHINE)
      setLoaded(true)
    })()
  }, [])

  const setMachine = useCallback(async (id: string) => {
    await SecureStore.setItemAsync(MACHINE_KEY, id).catch(() => undefined)
    setMachineId(id)
  }, [])

  const setServer = useCallback(
    async (url: string) => {
      if (url) await SecureStore.setItemAsync(SERVER_KEY, url)
      else await SecureStore.deleteItemAsync(SERVER_KEY)
      await setMachine(LOCAL_MACHINE)
      setHub(url)
    },
    [setMachine]
  )

  const server = hub ? machineBase(hub, machineId) : ""
  const value = useMemo(
    () => ({
      loaded,
      server,
      hub,
      machineId,
      installId,
      setServer,
      setMachine,
    }),
    [loaded, server, hub, machineId, installId, setServer, setMachine]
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
