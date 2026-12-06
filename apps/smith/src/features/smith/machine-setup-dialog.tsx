/**
 * The dialog that adds a machine or repairs its connection, without a
 * terminal. The hub runs the setup of `smith machine add` (or `reconnect`)
 * as a job; this dialog shows its steps, asks its questions with buttons,
 * and shows errors with a Retry. When SSH needs a password, the dialog
 * runs the same command in a terminal of the hub.
 *
 * Window level: `MachineSetupController` opens it on `smith:add-machine`
 * and `smith:repair-machine`.
 */
import * as React from "react"
import {
  CheckIcon,
  ChevronRightIcon,
  CircleIcon,
  MinusIcon,
  TerminalSquareIcon,
  XIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { emitSmithEvent, useSmithEvent } from "@/features/smith/agent/events"
import { errorText } from "@/features/smith/agent/shared"
import { fetchJson } from "@/features/smith/app-shell-utils"
import { useMachines } from "@/features/smith/machine-store"
import {
  keyTypeLabel,
  labelFromTarget,
  promptTitle,
  setupStepRows,
  tailnetCandidates,
  tailscaleApproval,
  tailnetTarget,
  targetProblem,
  type SetupJob,
  type SetupPrompt,
  type SetupStepRow,
} from "@/features/smith/machine-setup"
import { ApproveInTailscaleButton } from "@/features/smith/tailscale-approve-button"
import type { TailscaleDevicesResponse } from "@/lib/smith/api"
import {
  hubUrl,
  LOCAL_MACHINE_ID,
  machineApiUrl,
  openMachine,
} from "@/lib/smith/machine"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

type Mode =
  | { kind: "add"; target?: string }
  | { kind: "repair"; machineId: string }

/** Open Add Machine; `target` fills the SSH target, as `ali@macbook-air`. */
export function openAddMachine(target?: string) {
  emitSmithEvent("smith:add-machine", target ? { target } : {})
}

export function openRepairMachine(machineId: string) {
  emitSmithEvent("smith:repair-machine", { machineId })
}

/** Mounted once in the window: the setup dialog. */
export function MachineSetupController() {
  const [mode, setMode] = React.useState<Mode & { key: number }>()
  useSmithEvent("smith:add-machine", ({ target }) =>
    setMode({ kind: "add", ...(target ? { target } : {}), key: Date.now() })
  )
  useSmithEvent("smith:repair-machine", ({ machineId }) =>
    setMode({ kind: "repair", machineId, key: Date.now() })
  )
  if (!mode) return null
  return (
    <MachineSetupDialog
      key={mode.key}
      mode={mode}
      onClose={() => setMode(undefined)}
    />
  )
}

async function post<T>(path: string, body: unknown = {}) {
  return fetchJson<T>(hubUrl(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

/** The job, live from its event stream. */
function useSetupJob(job: SetupJob | undefined) {
  const [live, setLive] = React.useState(job)
  const id = job?.id
  React.useEffect(() => setLive(job), [job])
  React.useEffect(() => {
    if (!id || typeof EventSource === "undefined") return
    const source = new EventSource(
      hubUrl(`/api/machines/setup/${encodeURIComponent(id)}/events`)
    )
    source.onmessage = (event: MessageEvent<string>) => {
      try {
        const data = JSON.parse(event.data) as { job?: SetupJob }
        if (data.job?.id !== id) return
        setLive(data.job)
        if (data.job.endedAt) source.close()
      } catch {
        // Skip a bad event.
      }
    }
    return () => source.close()
  }, [id])
  return live
}

function MachineSetupDialog({
  mode,
  onClose,
}: {
  mode: Mode
  onClose: () => void
}) {
  const { machines } = useMachines()
  const repairing =
    mode.kind === "repair"
      ? machines.find((machine) => machine.id === mode.machineId)
      : undefined
  const [target, setTarget] = React.useState(
    mode.kind === "add" ? (mode.target ?? "") : ""
  )
  const [label, setLabel] = React.useState("")
  const [dataDir, setDataDir] = React.useState("")
  const [advanced, setAdvanced] = React.useState(false)
  const [started, setStarted] = React.useState<SetupJob>()
  const [starting, setStarting] = React.useState(false)
  const [startError, setStartError] = React.useState<string>()
  const job = useSetupJob(started)
  const problem = target ? targetProblem(target) : undefined
  const targetInput = React.useRef<HTMLInputElement>(null)

  const start = async (request: Mode) => {
    setStarting(true)
    setStartError(undefined)
    try {
      const result =
        request.kind === "add"
          ? await post<{ job: SetupJob }>("/api/machines/setup", {
              target: target.trim(),
              ...(label.trim() ? { label: label.trim() } : {}),
              ...(dataDir.trim() ? { dataDir: dataDir.trim() } : {}),
            })
          : await post<{ job: SetupJob }>(
              `/api/machines/${encodeURIComponent(request.machineId)}/repair`
            )
      setStarted(result.job)
    } catch (error) {
      setStartError(errorText(error))
    } finally {
      setStarting(false)
    }
  }

  // A repair starts at once. The ref keeps a second effect run from
  // starting a second job.
  const startedRepair = React.useRef(false)
  React.useEffect(() => {
    if (mode.kind !== "repair" || startedRepair.current) return
    startedRepair.current = true
    void start(mode)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Success closes the dialog.
  const reported = React.useRef<string | undefined>(undefined)
  React.useEffect(() => {
    if (job?.state !== "done" || reported.current === job.id) return
    reported.current = job.id
    toast.success(
      job.kind === "add" ? `Added ${job.label}` : `${job.label} is connected`
    )
    onClose()
  }, [job, onClose])

  const running = job ? !job.endedAt : false
  const close = () => {
    if (job && running)
      void post(
        `/api/machines/setup/${encodeURIComponent(job.id)}/cancel`
      ).catch(() => undefined)
    onClose()
  }

  const answer = async (prompt: SetupPrompt, yes: boolean) => {
    if (!job) return
    try {
      await post(`/api/machines/setup/${encodeURIComponent(job.id)}/answer`, {
        prompt: prompt.id,
        yes,
      })
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  const retry = () => {
    if (!job) return
    if (job.kind === "add" && !job.added) void start({ kind: "add" })
    else void start({ kind: "repair", machineId: job.machineId })
  }

  const openTerminal = async () => {
    if (!job) return
    try {
      const result = await post<{ jobId: string }>(
        `/api/machines/setup/${encodeURIComponent(job.id)}/terminal`
      )
      onClose()
      openMachine(LOCAL_MACHINE_ID, {
        action: { type: "open-job-terminal", jobId: result.jobId },
      })
      toast.info("Finish the setup in the terminal.")
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  const name =
    job?.label ??
    repairing?.label ??
    (label.trim() || labelFromTarget(target) || "the machine")
  const title =
    mode.kind === "add" ? "Add Machine" : `Repair Connection to ${name}`
  const showForm = mode.kind === "add" && !job

  return (
    <Dialog
      open
      focusPromptOnClose={false}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {showForm
              ? "The hub connects with SSH, installs Smith there if you agree, and starts it. Smith uses your SSH config, keys, and agent, and does not store passwords."
              : mode.kind === "add"
                ? `Setting up ${name} (${job?.target ?? target.trim()}).`
                : `The hub connects to ${name} again and starts Smith there if it does not run.`}
          </DialogDescription>
        </DialogHeader>
        {showForm ? (
          <form
            id="machine-setup-form"
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!targetProblem(target) && !starting)
                void start({ kind: "add" })
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="machine-setup-target">SSH target</Label>
              <Input
                ref={targetInput}
                id="machine-setup-target"
                autoFocus
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="user@host"
                value={target}
                aria-invalid={problem ? true : undefined}
                onChange={(event) => setTarget(event.target.value)}
              />
              <p
                className={cn(
                  "text-xs text-muted-foreground",
                  problem && "text-destructive"
                )}
              >
                {problem ??
                  "A host alias, user@host, a Tailscale MagicDNS name, or ssh://user@host:port."}
              </p>
              <TailnetDevices
                onPick={(name) => {
                  setTarget((current) => tailnetTarget(current, name))
                  targetInput.current?.focus()
                }}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="machine-setup-label">Name</Label>
              <Input
                id="machine-setup-label"
                placeholder={labelFromTarget(target) || "workbox"}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </div>
            <Collapsible open={advanced} onOpenChange={setAdvanced}>
              <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                <ChevronRightIcon
                  className={cn(
                    "size-3.5 transition-transform",
                    advanced && "rotate-90"
                  )}
                />
                Advanced
              </CollapsibleTrigger>
              <CollapsibleContent className="grid gap-1.5 pt-3">
                <Label htmlFor="machine-setup-data-dir">
                  Data folder on the machine
                </Label>
                <Input
                  id="machine-setup-data-dir"
                  placeholder="~/.smith"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={dataDir}
                  onChange={(event) => setDataDir(event.target.value)}
                />
              </CollapsibleContent>
            </Collapsible>
            {startError ? (
              <p className="text-sm text-destructive">{startError}</p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              Anyone who can open this hub can run commands on its machines.
            </p>
          </form>
        ) : job ? (
          <div className="grid gap-4">
            <SetupSteps rows={setupStepRows(job)} />
            {job.prompt ? (
              <SetupPromptCard
                key={job.prompt.id}
                prompt={job.prompt}
                label={job.label}
                onAnswer={(yes) => void answer(job.prompt!, yes)}
              />
            ) : null}
            {job.approval && !job.endedAt ? (
              <SetupApprovalCard approval={job.approval} />
            ) : null}
            {job.state === "failed" && job.error ? (
              <SetupError job={job} />
            ) : null}
          </div>
        ) : startError ? (
          <p className="text-sm text-destructive">{startError}</p>
        ) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner size="xs" /> Starting…
          </div>
        )}
        <DialogFooter>
          {showForm ? (
            <>
              <Button variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="machine-setup-form"
                disabled={Boolean(targetProblem(target)) || starting}
              >
                {starting ? <Spinner size="xs" /> : null}
                Add Machine
              </Button>
            </>
          ) : job?.state === "failed" ? (
            <>
              {mode.kind === "add" && !job.added ? (
                <Button
                  variant="ghost"
                  className="sm:mr-auto"
                  onClick={() => {
                    setStarted(undefined)
                    setStartError(undefined)
                  }}
                >
                  Back
                </Button>
              ) : null}
              <Button variant="outline" onClick={close}>
                Close
              </Button>
              {job.error?.needsTerminal ? (
                <Button variant="outline" onClick={() => void openTerminal()}>
                  <TerminalSquareIcon />
                  Open in Terminal
                </Button>
              ) : null}
              <Button disabled={starting} onClick={retry}>
                {starting ? <Spinner size="xs" /> : null}
                {tailscaleApproval(job.error) ? "Try Again" : "Retry"}
              </Button>
            </>
          ) : !job && startError && mode.kind === "repair" ? (
            <>
              <Button variant="outline" onClick={close}>
                Close
              </Button>
              <Button disabled={starting} onClick={() => void start(mode)}>
                Retry
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type TailnetState =
  | { kind: "loading" }
  | { kind: "done"; data: Extract<TailscaleDevicesResponse, { ok: true }> }
  | { kind: "failed" }

/**
 * The online computers of the tailnet that are not machines yet. A click
 * puts the name into the SSH target.
 */
function TailnetDevices({ onPick }: { onPick: (name: string) => void }) {
  const { machines } = useMachines()
  const [state, setState] = React.useState<TailnetState>({ kind: "loading" })
  React.useEffect(() => {
    let active = true
    fetchJson<TailscaleDevicesResponse>(
      machineApiUrl(LOCAL_MACHINE_ID, "/api/tailscale/devices")
    )
      .then((data) => {
        if (!active) return
        setState(data.ok ? { kind: "done", data } : { kind: "failed" })
      })
      // An older hub has no such route: show nothing.
      .catch(() => active && setState({ kind: "failed" }))
    return () => {
      active = false
    }
  }, [])

  if (state.kind === "failed") return null
  if (state.kind === "loading")
    return (
      <div className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
        <Spinner size="xs" /> Tailnet devices
      </div>
    )
  const { data } = state
  if (!data.available)
    return data.reason && data.reason !== "Tailscale is not installed" ? (
      <p className="pt-1 text-xs text-muted-foreground">{data.reason}.</p>
    ) : null
  const devices = tailnetCandidates(data.devices, data.self?.dnsName, machines)
  if (!devices.length) return null
  return (
    <div className="grid gap-1 pt-1">
      <p className="text-xs font-medium text-muted-foreground">
        Tailnet devices
      </p>
      <ul className="grid max-h-36 gap-0.5 overflow-y-auto">
        {devices.map((device) => (
          <li key={device.id}>
            <button
              type="button"
              className="flex w-full min-w-0 items-baseline gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              title={device.dnsName || device.name}
              onClick={() => onPick(device.name)}
            >
              <span className="shrink-0">{device.name}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {device.dnsName}
              </span>
              {device.os ? (
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {device.os}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function StepIcon({ state }: { state: SetupStepRow["state"] }) {
  if (state === "running") return <Spinner size="xs" />
  if (state === "done")
    return (
      <CheckIcon className="size-4 text-emerald-600 dark:text-emerald-500" />
    )
  if (state === "failed") return <XIcon className="size-4 text-destructive" />
  if (state === "skipped")
    return <MinusIcon className="size-4 text-muted-foreground" />
  return <CircleIcon className="size-3 text-muted-foreground/50" />
}

function SetupSteps({ rows }: { rows: Array<SetupStepRow> }) {
  return (
    <ol className="grid gap-2" aria-label="Setup steps">
      {rows.map((row) => (
        <li
          key={row.id}
          className={cn(
            "flex items-start gap-2.5 text-sm",
            row.state === "pending" && "text-muted-foreground"
          )}
        >
          <span className="flex size-5 shrink-0 items-center justify-center">
            <StepIcon state={row.state} />
          </span>
          <span className="min-w-0 flex-1">
            <span className={cn(row.state === "failed" && "text-destructive")}>
              {row.label}
            </span>
            {row.detail ? (
              <span className="block truncate text-xs text-muted-foreground">
                {row.detail}
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ol>
  )
}

function SetupPromptCard({
  prompt,
  label,
  onAnswer,
}: {
  prompt: SetupPrompt
  label: string
  onAnswer: (yes: boolean) => void
}) {
  const { title, confirm } = promptTitle(prompt, label)
  const [busy, setBusy] = React.useState(false)
  const reply = (yes: boolean) => {
    setBusy(true)
    onAnswer(yes)
  }
  return (
    <div
      role="alertdialog"
      aria-label={title}
      className="grid gap-3 rounded-lg border bg-muted/40 p-3 text-sm"
    >
      <p className="font-medium">{title}</p>
      {prompt.kind === "host-key" ? (
        <>
          <p className="text-muted-foreground">
            SSH does not know this machine yet. Trust it only when the
            fingerprint is the same as on the machine, for example from{" "}
            <code className="rounded bg-muted px-1 text-xs">
              ssh-keygen -lf /etc/ssh/ssh_host_
              {keyTypeLabel(prompt.keyType).toLowerCase()}_key.pub
            </code>
            .
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">Host</dt>
            <dd className="min-w-0 truncate">
              {prompt.host}
              {prompt.port !== 22 ? `:${prompt.port}` : ""}
            </dd>
            <dt className="text-muted-foreground">Key type</dt>
            <dd>{keyTypeLabel(prompt.keyType)}</dd>
            <dt className="text-muted-foreground">Fingerprint</dt>
            <dd className="font-mono break-all select-all">
              {prompt.fingerprint}
            </dd>
          </dl>
        </>
      ) : (
        <p className="text-muted-foreground">
          {prompt.installed
            ? `${label} has Smith ${prompt.installed}, which is too old for this hub. `
            : `Smith is not installed on ${label}. `}
          {prompt.kind === "update"
            ? "Smith updates with npm and restarts. Its agents continue after the restart."
            : "Smith installs with npm into ~/.local. It needs no root."}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => reply(false)}
        >
          Cancel
        </Button>
        <Button size="sm" disabled={busy} onClick={() => reply(true)}>
          {confirm}
        </Button>
      </div>
    </div>
  )
}

/** SSH waits for a Tailscale SSH check; the setup continues after it. */
function SetupApprovalCard({
  approval,
}: {
  approval: NonNullable<SetupJob["approval"]>
}) {
  return (
    <div
      role="status"
      className="grid gap-3 rounded-lg border bg-muted/40 p-3 text-sm"
    >
      <p className="font-medium">Needs approval</p>
      <p className="text-muted-foreground">
        {approval.message} Approve the connection in Tailscale. The setup
        continues after that.
      </p>
      {approval.url ? (
        <div className="flex justify-end">
          <ApproveInTailscaleButton url={approval.url} />
        </div>
      ) : null}
    </div>
  )
}

function SetupError({ job }: { job: SetupJob }) {
  const error = job.error!
  const [open, setOpen] = React.useState(false)
  if (error.canceled)
    return <p className="text-sm text-muted-foreground">{error.message}</p>
  const approval = tailscaleApproval(error)
  if (approval)
    return (
      <div className="grid gap-2 rounded-lg bg-destructive/10 p-3 text-sm">
        <p className="font-medium">Needs approval</p>
        <p className="text-muted-foreground">
          {error.reason === "tailscale-check"
            ? error.message
            : "Tailscale SSH needs approval."}{" "}
          Approve the connection in Tailscale, then click Try Again.
        </p>
        {approval.url ? (
          <div>
            <ApproveInTailscaleButton url={approval.url} variant="outline" />
          </div>
        ) : null}
        {error.detail ? (
          <Collapsible open={open} onOpenChange={setOpen}>
            <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <ChevronRightIcon
                className={cn(
                  "size-3.5 transition-transform",
                  open && "rotate-90"
                )}
              />
              Details
            </CollapsibleTrigger>
            <CollapsibleContent>
              <pre className="mt-2 max-h-40 overflow-auto rounded bg-background/60 p-2 text-xs whitespace-pre-wrap">
                {error.detail}
              </pre>
            </CollapsibleContent>
          </Collapsible>
        ) : null}
      </div>
    )
  return (
    <div className="grid gap-2 rounded-lg bg-destructive/10 p-3 text-sm">
      <p className="text-destructive">{error.message}</p>
      {error.needsTerminal ? (
        <p className="text-muted-foreground">
          The web cannot type a password for SSH. Open in Terminal runs the same
          setup in a terminal on this hub, where SSH can ask for it.
        </p>
      ) : null}
      {error.url ? (
        <a
          className="text-sm underline"
          href={error.url}
          target="_blank"
          rel="noreferrer"
        >
          Approve the connection
        </a>
      ) : null}
      {error.detail ? (
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronRightIcon
              className={cn(
                "size-3.5 transition-transform",
                open && "rotate-90"
              )}
            />
            Details
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre className="mt-2 max-h-40 overflow-auto rounded bg-background/60 p-2 text-xs whitespace-pre-wrap">
              {error.detail}
            </pre>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  )
}
