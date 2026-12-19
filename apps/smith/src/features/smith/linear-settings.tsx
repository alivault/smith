/**
 * Settings → Linear: the OAuth app of the user, the install of Smith as an
 * app user of the workspace, the Linear user of "My issues", the Smith
 * project of each Linear team and project, and the webhook that Tailscale
 * Funnel makes public. The data is the hub's
 * (`server/src/services/linear-routes.ts`); secrets go to the hub and never
 * come back.
 */
import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"

import { errorText } from "@/features/smith/agent/shared"
import {
  linearKeys,
  postLinear,
  useLinearDirectory,
  useLinearStatus,
  type LinearMapping,
  type LinearStatus,
} from "@/features/smith/linear-data"
import { refreshLinearKeys } from "@/features/smith/linear-issue-link"
import { useMachines } from "@/features/smith/machine-store"
import {
  registerSettingsPage,
  SettingsEditPage,
  SettingsListPage,
  useCloseSettingsPage,
  useOpenSettingsPage,
  type SettingsItem,
  type SettingsPageProps,
} from "@/features/smith/settings-pages"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/smith/toast"

function copy(text: string, what: string) {
  void copyTextToClipboard(text).then(
    () => toast.success(`Copied the ${what}`),
    () => toast.error(`Could not copy the ${what}`)
  )
}

function useSaveSettings(viewerContextId: string) {
  const queryClient = useQueryClient()
  return async (body: Record<string, unknown>) => {
    const status = await postLinear<LinearStatus>(
      "settings",
      viewerContextId,
      body
    )
    queryClient.setQueryData(linearKeys.status(), status)
    return undefined
  }
}

function useSaveMappings(viewerContextId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (mappings: Array<LinearMapping>) =>
      postLinear<{ ok: true; mappings: Array<LinearMapping> }>(
        "mappings",
        viewerContextId,
        { mappings }
      ),
    onSuccess: (data) => {
      queryClient.setQueryData<LinearStatus>(linearKeys.status(), (current) =>
        current ? { ...current, mappings: data.mappings } : current
      )
      void queryClient.invalidateQueries({ queryKey: linearKeys.all })
    },
    onError: (error) => toast.error(errorText(error)),
  })
}

/** The machine label and folder of a mapping. */
function useMappingLabel() {
  const { machines } = useMachines()
  return (mapping: LinearMapping | undefined) => {
    if (!mapping) return "Not set"
    const machine = machines.find((entry) => entry.id === mapping.machineId)
    const folder = mapping.cwd.split("/").filter(Boolean).at(-1) ?? mapping.cwd
    return machines.length > 1
      ? `${machine?.label ?? mapping.machineId}: ${folder}`
      : folder
  }
}

function LinearPage({ viewerContextId }: SettingsPageProps) {
  const queryClient = useQueryClient()
  const openPage = useOpenSettingsPage()
  const [waiting, setWaiting] = React.useState(false)
  const [confirmDisconnect, setConfirmDisconnect] = React.useState(false)
  const status = useLinearStatus(viewerContextId, {
    refetchInterval: waiting ? 2000 : false,
  })
  const data = status.data
  const connected = Boolean(data?.connected)
  const directory = useLinearDirectory(viewerContextId, connected)
  const mappingLabel = useMappingLabel()

  React.useEffect(() => {
    if (waiting && connected) {
      setWaiting(false)
      toast.success(`Connected to ${data?.workspace?.name ?? "Linear"}`)
      void queryClient.invalidateQueries({ queryKey: linearKeys.all })
      void refreshLinearKeys()
    }
  }, [waiting, connected])

  const connect = useMutation({
    mutationFn: () =>
      postLinear<{ ok: true; url: string }>("connect", viewerContextId, {}),
    onSuccess: ({ url }) => {
      setWaiting(true)
      window.open(url, "_blank", "noopener")
    },
    onError: (error) => toast.error(errorText(error)),
  })
  const disconnect = useMutation({
    mutationFn: () =>
      postLinear<LinearStatus>("disconnect", viewerContextId, {}),
    onSuccess: (next) => {
      setConfirmDisconnect(false)
      queryClient.setQueryData(linearKeys.status(), next)
      void refreshLinearKeys()
      void queryClient.invalidateQueries({ queryKey: linearKeys.all })
    },
    onError: (error) => toast.error(errorText(error)),
  })

  const mappingOf = (kind: LinearMapping["kind"], id: string) =>
    data?.mappings.find((mapping) => mapping.kind === kind && mapping.id === id)
  const projectItems: Array<SettingsItem> = [
    ...(directory.data?.teams ?? []).map((team) => ({
      id: `team-${team.id}`,
      title: `${team.key} · ${team.name}`,
      description:
        "Team: issues of all its projects, unless a project has its own folder",
      value: mappingLabel(mappingOf("team", team.id)),
      submenu: true,
      keywords: ["team", "map", "folder", "project", team.key],
      onSelect: () =>
        openPage({
          key: "linear-mapping",
          params: {
            kind: "team",
            id: team.id,
            name: `${team.key} · ${team.name}`,
          },
        }),
    })),
    ...(directory.data?.projects ?? []).map((project) => ({
      id: `project-${project.id}`,
      title: project.name,
      description: "Linear project",
      value: mappingLabel(mappingOf("project", project.id)),
      submenu: true,
      keywords: ["project", "map", "folder"],
      onSelect: () =>
        openPage({
          key: "linear-mapping",
          params: { kind: "project", id: project.id, name: project.name },
        }),
    })),
  ]

  const webhook = data?.webhook
  const listener = webhook?.listener
  const origin = window.location.origin
  return (
    <SettingsListPage
      title="Linear"
      subtitle={
        connected
          ? `Smith in ${data?.workspace?.name ?? "your workspace"}`
          : "Delegate Linear issues to Smith"
      }
      loading={status.isLoading}
      groups={[
        {
          heading: "Workspace",
          items: [
            connected
              ? {
                  id: "disconnect",
                  title: confirmDisconnect
                    ? "Disconnect from Linear?"
                    : `Connected to ${data?.workspace?.name ?? "Linear"}`,
                  description: confirmDisconnect
                    ? "Select again to disconnect. Smith forgets its token."
                    : `Smith is the app user ${data?.appUser?.name ?? "Smith"}. Select to disconnect.`,
                  destructive: confirmDisconnect,
                  busy: disconnect.isPending,
                  keywords: ["disconnect", "connected", "workspace"],
                  onSelect: () =>
                    confirmDisconnect
                      ? disconnect.mutate()
                      : setConfirmDisconnect(true),
                }
              : {
                  id: "connect",
                  title: waiting ? "Waiting for Linear…" : "Connect to Linear",
                  description: data?.configured
                    ? "Install Smith in your workspace as an app user. You need to be an admin."
                    : "Enter the client ID and secret of your Linear app first.",
                  disabled: !data?.configured,
                  busy: connect.isPending || waiting,
                  keywords: ["connect", "install", "oauth", "sign in"],
                  onSelect: () => connect.mutate(),
                },
            ...(connected
              ? [
                  {
                    id: "me",
                    title: "You in Linear",
                    description:
                      "My issues shows the issues assigned to this person.",
                    value: data?.me?.name ?? "Not set",
                    submenu: true,
                    keywords: ["me", "user", "assignee", "my issues"],
                    onSelect: () => openPage({ key: "linear-me" }),
                  },
                ]
              : []),
          ],
        },
        {
          heading: "Linear app",
          items: [
            {
              id: "client-id",
              title: "Client ID",
              value: data?.clientId || "Not set",
              submenu: true,
              keywords: ["oauth", "client", "application"],
              onSelect: () =>
                openPage({ key: "linear-edit", params: { field: "clientId" } }),
            },
            {
              id: "client-secret",
              title: "Client secret",
              value: data?.clientSecretSet ? "Set" : "Not set",
              submenu: true,
              keywords: ["oauth", "secret", "application"],
              onSelect: () =>
                openPage({
                  key: "linear-edit",
                  params: { field: "clientSecret" },
                }),
            },
            {
              id: "redirect-url",
              title: "Callback URL",
              description: data?.redirectUrl,
              value: "Copy",
              keywords: ["redirect", "callback", "oauth"],
              onSelect: () => data && copy(data.redirectUrl, "callback URL"),
            },
            {
              id: "icon-url",
              title: "App icon",
              description: `${origin}/icon-512.png`,
              value: "Copy",
              keywords: ["icon", "logo"],
              onSelect: () => copy(`${origin}/icon-512.png`, "icon URL"),
            },
          ],
        },
        {
          heading: "Smith projects",
          items: connected
            ? directory.isLoading
              ? [
                  {
                    id: "projects-loading",
                    title: "Loading teams…",
                    busy: true,
                  },
                ]
              : directory.error
                ? [
                    {
                      id: "projects-error",
                      title: "Could not load the teams",
                      description: errorText(directory.error),
                    },
                  ]
                : projectItems
            : [],
        },
        {
          heading: "Webhook (agent sessions)",
          items: webhook
            ? [
                {
                  id: "webhook-url",
                  title: "Webhook URL",
                  description: webhook.url,
                  value: "Copy",
                  keywords: ["webhook", "url", "funnel"],
                  onSelect: () => copy(webhook.url, "webhook URL"),
                },
                {
                  id: "webhook-secret",
                  title: "Signing secret",
                  value: webhook.secretSet ? "Set" : "Not set",
                  submenu: true,
                  keywords: ["webhook", "secret", "signature"],
                  onSelect: () =>
                    openPage({
                      key: "linear-edit",
                      params: { field: "webhookSecret" },
                    }),
                },
                {
                  id: "funnel-command",
                  title: "Tailscale Funnel command",
                  description: webhook.funnelCommand,
                  value: "Copy",
                  keywords: ["tailscale", "funnel", "command", "public"],
                  onSelect: () => copy(webhook.funnelCommand, "command"),
                },
                {
                  id: "webhook-port",
                  title: "Listener port",
                  description: listener
                    ? listener.listening
                      ? `Listens on 127.0.0.1:${listener.port}${listener.lastEventAt ? `. Last event ${new Date(listener.lastEventAt).toLocaleString()}` : ""}${listener.lastRejected ? `. Refused one at ${new Date(listener.lastRejected.at).toLocaleTimeString()}: ${listener.lastRejected.reason}` : ""}`
                      : listener.error
                        ? `Cannot listen: ${listener.error}`
                        : "Not listening: set the signing secret"
                    : "Only this port is public, and only for the webhook path",
                  value: String(webhook.port),
                  submenu: true,
                  keywords: ["port", "listener", "webhook"],
                  onSelect: () =>
                    openPage({
                      key: "linear-edit",
                      params: { field: "webhookPort" },
                    }),
                },
                {
                  id: "funnel-port",
                  title: "Funnel port",
                  description: "The public HTTPS port: 443, 8443, or 10000",
                  value: String(webhook.funnelPort),
                  submenu: true,
                  keywords: ["port", "funnel", "https"],
                  onSelect: () =>
                    openPage({
                      key: "linear-edit",
                      params: { field: "funnelPort" },
                    }),
                },
              ]
            : [],
        },
      ]}
      note={<SetupSteps status={data} />}
    />
  )
}

/** The steps that the user follows in Linear. */
function SetupSteps({ status }: { status: LinearStatus | undefined }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="font-medium text-foreground">Set up</div>
      <ol className="list-decimal space-y-1 pl-4">
        <li>
          In Linear, open Settings → API → Applications, and create a new
          application. Name: <b>Smith</b>. Icon: the App icon above.
        </li>
        <li>
          Callback URLs: the Callback URL above
          {status ? (
            <>
              {" "}
              (<code>{status.redirectUrl}</code>)
            </>
          ) : null}
          .
        </li>
        <li>
          Turn on Webhooks. URL: the Webhook URL above
          {status ? (
            <>
              {" "}
              (<code>{status.webhook.url}</code>)
            </>
          ) : null}
          . Check <b>Agent session events</b>. Smith needs no other events.
        </li>
        <li>
          Save. Copy the client ID, the client secret, and the webhook signing
          secret into the fields above.
        </li>
        <li>
          On this machine, run the Tailscale Funnel command
          {status ? (
            <>
              {" "}
              <code>{status.webhook.funnelCommand}</code>
            </>
          ) : null}
          . It makes only the webhook listener public. Stop it with{" "}
          <code>
            {status?.webhook.funnelOffCommand ?? "tailscale funnel off"}
          </code>
          .
        </li>
        <li>
          Select Connect to Linear (a workspace admin must approve), choose
          yourself under You in Linear, and set a Smith project for each team or
          project.
        </li>
        <li>
          Then delegate an issue to Smith or mention @Smith in a comment. Smith
          answers there with its questions and its final answer. It never
          changes the status of an issue.
        </li>
      </ol>
    </div>
  )
}

const EDIT_FIELDS: Record<
  string,
  {
    title: string
    description: string
    placeholder?: string
    secret?: boolean
    initial: (status: LinearStatus | undefined) => string
    value: (text: string) => Record<string, unknown> | string
  }
> = {
  clientId: {
    title: "Client ID",
    description: "From your Linear application's page.",
    initial: (status) => status?.clientId ?? "",
    value: (text) => ({ clientId: text }),
  },
  clientSecret: {
    title: "Client secret",
    description:
      "From your Linear application's page. Smith keeps it on the hub and never shows it again.",
    secret: true,
    initial: () => "",
    value: (text) => ({ clientSecret: text }),
  },
  webhookSecret: {
    title: "Webhook signing secret",
    description:
      "From the Webhooks part of your Linear application. The listener refuses events without a valid signature.",
    secret: true,
    initial: () => "",
    value: (text) => ({ webhookSecret: text }),
  },
  webhookPort: {
    title: "Listener port",
    description:
      "The local port of the webhook listener. Tailscale Funnel sends the webhooks to it.",
    initial: (status) => String(status?.webhook.port ?? ""),
    value: (text) =>
      /^\d+$/.test(text.trim())
        ? { webhookPort: Number(text) }
        : "Enter a port number",
  },
  funnelPort: {
    title: "Funnel port",
    description: "Tailscale Funnel can use 443, 8443, or 10000.",
    initial: (status) => String(status?.webhook.funnelPort ?? ""),
    value: (text) =>
      ["443", "8443", "10000"].includes(text.trim())
        ? { funnelPort: Number(text) }
        : "Enter 443, 8443, or 10000",
  },
}

function LinearEditPage({ viewerContextId, params }: SettingsPageProps) {
  const status = useLinearStatus(viewerContextId)
  const save = useSaveSettings(viewerContextId)
  const field = EDIT_FIELDS[params.field ?? ""]
  if (!field) return null
  return (
    <SettingsEditPage
      title={field.title}
      description={field.description}
      initial={field.initial(status.data)}
      placeholder={field.secret ? "Paste the secret" : undefined}
      onSave={(text) => {
        const body = field.value(text.trim())
        if (typeof body === "string") return body
        return save(body)
      }}
    />
  )
}

function LinearMePage({ viewerContextId }: SettingsPageProps) {
  const status = useLinearStatus(viewerContextId)
  const directory = useLinearDirectory(viewerContextId, true)
  const save = useSaveSettings(viewerContextId)
  const close = useCloseSettingsPage()
  const choose = (me: { id: string; name: string } | null) => {
    void save({ me }).then(close, (error: unknown) =>
      toast.error(errorText(error))
    )
  }
  return (
    <SettingsListPage
      title="You in Linear"
      subtitle="My issues shows the issues assigned to this person"
      loading={directory.isLoading}
      groups={[
        {
          items: (directory.data?.users ?? []).map((user) => ({
            id: `user-${user.id}`,
            title: user.name,
            chosen: status.data?.me?.id === user.id,
            onSelect: () => choose(user),
          })),
        },
      ]}
    />
  )
}

function LinearMappingPage({ viewerContextId, params }: SettingsPageProps) {
  const status = useLinearStatus(viewerContextId)
  const { machines } = useMachines()
  const saveMappings = useSaveMappings(viewerContextId)
  const close = useCloseSettingsPage()
  const openPage = useOpenSettingsPage()
  const kind: LinearMapping["kind"] =
    params.kind === "project" ? "project" : "team"
  const id = params.id ?? ""
  const mappings = status.data?.mappings ?? []
  const current = mappings.find(
    (mapping) => mapping.kind === kind && mapping.id === id
  )
  const set = (machineId: string, cwd: string | null) => {
    const others = mappings.filter(
      (mapping) => !(mapping.kind === kind && mapping.id === id)
    )
    const next: Array<LinearMapping> = cwd
      ? [...others, { kind, id, name: params.name ?? "", machineId, cwd }]
      : others
    saveMappings.mutate(next, { onSuccess: close })
  }
  return (
    <SettingsListPage
      title={params.name ?? "Linear"}
      subtitle={
        kind === "team"
          ? "The Smith project for the issues of this team"
          : "The Smith project for the issues of this Linear project"
      }
      groups={[
        ...machines.map((machine) => ({
          heading: machines.length > 1 ? machine.label : "Projects",
          items: [
            ...(machine.summary?.projects ?? []).map((project) => ({
              id: `${machine.id}:${project}`,
              title: project.split("/").filter(Boolean).at(-1) ?? project,
              description: project,
              chosen:
                current?.machineId === machine.id && current.cwd === project,
              busy:
                saveMappings.isPending &&
                saveMappings.variables?.some(
                  (mapping) =>
                    mapping.machineId === machine.id && mapping.cwd === project
                ),
              keywords: [machine.label],
              onSelect: () => set(machine.id, project),
            })),
            {
              id: `${machine.id}:other`,
              title: "Other folder…",
              description: `A folder on ${machine.label}`,
              submenu: true,
              onSelect: () =>
                openPage({
                  key: "linear-mapping-folder",
                  params: { ...params, machine: machine.id },
                }),
            },
          ],
        })),
        ...(current
          ? [
              {
                items: [
                  {
                    id: "remove",
                    title: "Remove",
                    description: "Issues of it then need another mapping.",
                    destructive: true,
                    onSelect: () => set(current.machineId, null),
                  },
                ],
              },
            ]
          : []),
      ]}
    />
  )
}

function LinearMappingFolderPage({
  viewerContextId,
  params,
}: SettingsPageProps) {
  const status = useLinearStatus(viewerContextId)
  const queryClient = useQueryClient()
  const kind = params.kind === "project" ? "project" : "team"
  const id = params.id ?? ""
  const machineId = params.machine ?? "local"
  const current = status.data?.mappings.find(
    (mapping) => mapping.kind === kind && mapping.id === id
  )
  return (
    <SettingsEditPage
      title={`Folder for ${params.name ?? "Linear"}`}
      description="The absolute path of a git repository on the machine, as /Users/me/code/app or ~/code/app."
      initial={current?.machineId === machineId ? current.cwd : ""}
      placeholder="~/code/app"
      onSave={async (text) => {
        const cwd = text.trim()
        if (!cwd.startsWith("/") && !cwd.startsWith("~"))
          return "Enter an absolute path"
        const mappings = [
          ...(status.data?.mappings ?? []).filter(
            (mapping) => !(mapping.kind === kind && mapping.id === id)
          ),
          { kind, id, name: params.name ?? "", machineId, cwd },
        ]
        await postLinear("mappings", viewerContextId, { mappings })
        await queryClient.invalidateQueries({ queryKey: linearKeys.all })
        return undefined
      }}
    />
  )
}

registerSettingsPage({
  key: "linear",
  Component: LinearPage,
  entry: {
    group: "Agent",
    title: "Linear",
    description:
      "Connect Smith to Linear: delegate issues to Smith and see your issues.",
    keywords: ["linear", "issues", "tickets", "delegate", "webhook", "oauth"],
    order: 37,
    feature: "linear",
  },
})
registerSettingsPage({ key: "linear-edit", Component: LinearEditPage })
registerSettingsPage({ key: "linear-me", Component: LinearMePage })
registerSettingsPage({ key: "linear-mapping", Component: LinearMappingPage })
registerSettingsPage({
  key: "linear-mapping-folder",
  Component: LinearMappingFolderPage,
})
