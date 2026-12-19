import * as React from "react"

import { Button } from "@/components/ui/button"
import {
  forgetPairing,
  isPaired,
  listTabs,
  pairDevice,
  remoteExtensions,
  shareTab,
  type RemoteExtension,
  type RemoteTab,
  type TabList,
  type TabTarget,
} from "./remote-tabs"

function TabLabel({ tab }: { tab: RemoteTab }) {
  return (
    <span className="block min-w-0 [overflow-wrap:anywhere] whitespace-normal">
      <bdi className="block font-medium">{tab.title}</bdi>
      <bdi dir="ltr" className="block text-xs text-muted-foreground">
        {tab.origin}
      </bdi>
    </span>
  )
}

export function RemoteTabPicker({ target }: { target: TabTarget }) {
  const codeInput = React.useRef<HTMLInputElement>(null)
  const confirmation = React.useRef<HTMLDivElement>(null)
  const [extensions, setExtensions] = React.useState<RemoteExtension[]>()
  const [extension, setExtension] = React.useState<RemoteExtension>()
  const [paired, setPaired] = React.useState(false)
  const [list, setList] = React.useState<TabList>()
  const [selected, setSelected] = React.useState<RemoteTab>()
  const [busy, setBusy] = React.useState("")
  const [error, setError] = React.useState("")
  const [shared, setShared] = React.useState(false)

  React.useEffect(() => {
    if (selected) confirmation.current?.focus()
  }, [selected])

  async function run(label: string, task: () => Promise<void> | void) {
    setBusy(label)
    setError("")
    try {
      await task()
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not reach Chrome. Try again."
      )
    } finally {
      setBusy("")
    }
  }

  function refresh() {
    void run("Checking extensions…", async () => {
      setExtension(undefined)
      setList(undefined)
      setSelected(undefined)
      setExtensions(await remoteExtensions())
    })
  }

  function choose(entry: RemoteExtension) {
    void run("Checking pairing…", () => {
      setPaired(isPaired(entry.id))
      setExtension(entry)
      setList(undefined)
      setSelected(undefined)
    })
  }

  const enabled = extension?.connected && extension.remoteTabs
  if (shared) return <p role="status">Tab shared. Stop sharing in Chrome.</p>
  return (
    <fieldset
      disabled={Boolean(busy)}
      className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]"
    >
      <legend className="sr-only">Remote tab sharing</legend>
      <div className="flex flex-wrap items-center gap-2">
        {extensions ? (
          <span className="font-medium">Remote tab sharing</span>
        ) : null}
        <Button variant="outline" onClick={refresh}>
          {extensions ? "Refresh extensions" : "Remote tab sharing"}
        </Button>
      </div>
      {extensions ? (
        <>
          {!extensions.some((entry) => entry.connected && entry.remoteTabs) ? (
            <p>
              Open the Smith extension’s options in desktop Chrome and turn on
              Remote tab sharing.
            </p>
          ) : null}
          {extensions.length ? (
            <div className="flex flex-wrap gap-2">
              {extensions.map((entry) => (
                <Button
                  key={entry.id}
                  variant={entry.id === extension?.id ? "secondary" : "outline"}
                  className="h-auto min-h-10 max-w-full whitespace-normal"
                  aria-pressed={entry.id === extension?.id}
                  onClick={() => choose(entry)}
                >
                  <span>
                    <bdi>{entry.name}</bdi>
                    {!entry.connected
                      ? " (offline)"
                      : !entry.remoteTabs
                        ? " (off)"
                        : ""}
                  </span>
                </Button>
              ))}
            </div>
          ) : (
            <p>No paired extensions. Start in Settings → Browser extension.</p>
          )}
        </>
      ) : null}
      {extension && enabled && !paired ? (
        <form
          key={extension.id}
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            const form = event.currentTarget
            const code = codeInput.current?.value
            form.reset()
            if (typeof code === "string")
              void run("Pairing…", async () => {
                await pairDevice(extension.id, code)
                setPaired(true)
              })
          }}
        >
          <p>
            In desktop Chrome, open the Smith extension’s options and generate a
            pairing code under Remote tab sharing. Pair once per extension on a
            device you trust.
          </p>
          <label className="block">
            8-digit pairing code
            <input
              ref={codeInput}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              required
              pattern="[0-9]{8}"
              maxLength={8}
              className="mt-1 block h-10 w-full rounded-md border bg-background px-3 text-base"
            />
          </label>
          <Button type="submit">Pair this device</Button>
        </form>
      ) : null}
      {extension && paired ? (
        <div className="flex flex-wrap gap-2">
          {enabled ? (
            <Button
              variant="outline"
              onClick={() =>
                void run("Loading tabs…", async () => {
                  setSelected(undefined)
                  setList(undefined)
                  setList(await listTabs(extension.id, target))
                })
              }
            >
              {list ? "Refresh tabs" : "Show tabs"}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            onClick={() =>
              void run("Forgetting…", () => {
                forgetPairing(extension.id)
                setPaired(false)
                setList(undefined)
                setSelected(undefined)
              })
            }
          >
            Forget this device
          </Button>
        </div>
      ) : null}
      {extension && list ? (
        selected ? (
          <div
            ref={confirmation}
            tabIndex={-1}
            role="group"
            aria-label="Confirm tab sharing"
            className="space-y-2 rounded-lg border bg-background p-3"
          >
            <TabLabel tab={selected} />
            <p>
              Share this tab with{" "}
              <strong>
                <bdi>{list.request.title}</bdi>
              </strong>{" "}
              ({target.machineId} / {target.agentId})?
            </p>
            <p>
              The agent can use this tab with your logins until you stop sharing
              in Chrome.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setSelected(undefined)}>
                Back to tabs
              </Button>
              <Button
                onClick={() =>
                  void run("Sharing…", async () => {
                    setSelected(undefined)
                    setList(undefined)
                    await shareTab(extension.id, list.request, selected.id)
                    setShared(true)
                  })
                }
              >
                Share tab
              </Button>
            </div>
          </div>
        ) : list.tabs.length ? (
          <div
            role="group"
            aria-label="Chrome tabs"
            className="max-h-64 space-y-1 overflow-y-auto p-1"
          >
            {list.tabs.map((tab) => (
              <Button
                key={tab.id}
                variant="outline"
                className="h-auto min-h-11 w-full justify-start py-2 text-left"
                onClick={() => setSelected(tab)}
              >
                <TabLabel tab={tab} />
              </Button>
            ))}
          </div>
        ) : (
          <p role="status">
            No available tabs. Open a regular web page in Chrome and refresh
            tabs.
          </p>
        )
      ) : null}
      <p role="status" className="empty:hidden">
        {busy}
      </p>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}
