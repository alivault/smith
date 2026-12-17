/**
 * The Linear tab of the right sidebar: My issues (assigned to the user, and
 * delegated to Smith), filters by team and status, a search, and an issue
 * view with Start agent. Linear is hub data (`linear-data.ts`), so the tab
 * shows the same issues on every machine; Start agent creates the agent on
 * the machine of the issue's mapping.
 */
import * as React from "react"
import { useMutation } from "@tanstack/react-query"
import {
  BotIcon,
  CheckIcon,
  ChevronLeftIcon,
  ExternalLinkIcon,
  InboxIcon,
  ListFilterIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { emitSmithEvent } from "@/features/smith/agent/events"
import {
  LINEAR_STATE_FILTERS,
  postLinear,
  shortPath,
  useLinearDirectory,
  useLinearIssue,
  useLinearIssues,
  useLinearStatus,
  type LinearIssueFilters,
  type LinearIssueSummary,
} from "@/features/smith/linear-data"
import { MarkdownBlock } from "@/features/smith/markdown-renderer"
import {
  ageText,
  EmptyState,
  formatAge,
  formatFullDate,
  SPLIT_VIEW_MIN_WIDTH,
  useToolbarButtonSize,
} from "@/features/smith/right-sidebar-issues"
import { GitSectionNote } from "@/features/smith/right-sidebar-section-note"
import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import { LinearMarkIcon, LinearStateIcon } from "@/features/smith/linear-icons"
import { useElementWidth } from "@/hooks/use-element-width"
import { useIsMobile } from "@/hooks/use-mobile"
import { openAgent } from "@/lib/smith/machine"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

function LabelDot({ label }: { label: { name: string; color: string } }) {
  return (
    <span className="inline-flex max-w-32 min-w-0 shrink-0 items-center gap-1">
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: label.color }}
      />
      <span className="truncate">{label.name}</span>
    </span>
  )
}

const SCOPES: Array<{ value: LinearIssueFilters["scope"]; label: string }> = [
  { value: "mine", label: "My issues" },
  { value: "assigned", label: "Assigned to me" },
  { value: "delegated", label: "Delegated to Smith" },
  { value: "all", label: "All issues" },
]

function stateFilterLabel(value: string) {
  return (
    LINEAR_STATE_FILTERS.find((filter) => filter.value === value)?.label ??
    value
  )
}

function FilterMenu({
  filters,
  teams,
  onChange,
  onRefresh,
  urlKey,
  buttonClassName,
}: {
  filters: LinearIssueFilters
  teams: Array<{ id: string; key: string; name: string }>
  onChange: (change: Partial<LinearIssueFilters>) => void
  onRefresh: () => void
  urlKey: string
  buttonClassName?: string
}) {
  const filtered =
    filters.scope !== "mine" ||
    Boolean(filters.team) ||
    filters.state !== "open"
  const team = teams.find((item) => item.id === filters.team)
  return (
    <DropdownMenu>
      <TitleTooltip title="Filter">
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Filter issues"
              className={cn(
                buttonClassName,
                filtered && "bg-primary/10 text-primary hover:text-primary"
              )}
            >
              <ListFilterIcon />
            </Button>
          }
        />
      </TitleTooltip>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Issues</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={filters.scope}
            onValueChange={(value) =>
              onChange({ scope: value as LinearIssueFilters["scope"] })
            }
          >
            {SCOPES.map((scope) => (
              <DropdownMenuRadioItem
                key={scope.value}
                value={scope.value}
                closeOnClick
              >
                {scope.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <UsersIcon />
            <span className="flex-1">Team</span>
            <span className="max-w-24 truncate text-xs text-muted-foreground">
              {team?.key ?? "Any"}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 min-w-48">
            <DropdownMenuItem onClick={() => onChange({ team: "" })}>
              <CheckIcon className={cn("size-3.5", team && "invisible")} />
              Any team
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {teams.map((item) => (
              <DropdownMenuItem
                key={item.id}
                onClick={() => onChange({ team: item.id })}
              >
                <CheckIcon
                  className={cn(
                    "size-3.5",
                    filters.team !== item.id && "invisible"
                  )}
                />
                {item.key} · {item.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <LinearStateIcon
              state={{
                id: "",
                name: "Status",
                type: "started",
                color: "currentColor",
              }}
            />
            <span className="flex-1">Status</span>
            <span className="max-w-24 truncate text-xs text-muted-foreground">
              {stateFilterLabel(filters.state)}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-44">
            {LINEAR_STATE_FILTERS.map((filter) => (
              <DropdownMenuItem
                key={filter.value || "any"}
                onClick={() => onChange({ state: filter.value })}
              >
                <CheckIcon
                  className={cn(
                    "size-3.5",
                    filters.state !== filter.value && "invisible"
                  )}
                />
                {filter.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onRefresh}>
          <RefreshCwIcon />
          Refresh
        </DropdownMenuItem>
        {urlKey ? (
          <DropdownMenuItem
            render={
              <a
                href={`https://linear.app/${urlKey}/my-issues`}
                target="_blank"
                rel="noreferrer"
              />
            }
          >
            <ExternalLinkIcon />
            Open Linear
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function FilterToken({
  children,
  onRemove,
}: {
  children: string
  onRemove: () => void
}) {
  return (
    <span className="inline-flex h-6 max-w-44 items-center gap-1 rounded-full bg-primary/10 pr-0.5 pl-2 text-xs font-medium text-primary">
      <span className="min-w-0 truncate">{children}</span>
      <button
        type="button"
        aria-label={`Remove the filter ${children}`}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-primary/15"
        onClick={onRemove}
      >
        <XIcon className="size-3" />
      </button>
    </span>
  )
}

function IssueRow({
  issue,
  selected,
  appUserId,
  onOpen,
}: {
  issue: LinearIssueSummary
  selected: boolean
  appUserId: string | undefined
  onOpen: () => void
}) {
  const delegated = Boolean(appUserId && issue.delegate?.id === appUserId)
  return (
    <button
      type="button"
      aria-current={selected || undefined}
      onClick={onOpen}
      data-row-separator
      className={cn(
        "flex min-h-11 w-full min-w-0 items-start gap-2 rounded-lg px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        selected ? "bg-primary/10" : "hover:bg-muted/70"
      )}
    >
      <span className="pt-0.5">
        <LinearStateIcon state={issue.state} />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-5 font-semibold wrap-break-word">
            {issue.title}
          </span>
          <span
            className="shrink-0 text-xs text-muted-foreground tabular-nums"
            title={formatFullDate(issue.updatedAt)}
          >
            {formatAge(issue.updatedAt)}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="shrink-0 tabular-nums">{issue.identifier}</span>
          {delegated ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-primary">
              <BotIcon className="size-3" />
              Smith
            </span>
          ) : null}
          <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
            {issue.labels.map((label) => (
              <LabelDot key={label.name} label={label} />
            ))}
          </span>
        </span>
      </span>
    </button>
  )
}

function useStartAgent(viewerContextId: string) {
  return useMutation({
    mutationFn: (id: string) =>
      postLinear<{
        ok: true
        machineId: string
        agentId: string
        identifier: string
      }>("start", viewerContextId, { id }),
    onSuccess: (started) => {
      toast.success(`Started an agent on ${started.identifier}`)
      openAgent({ machineId: started.machineId, agentId: started.agentId })
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, "Could not start the agent")),
  })
}

function IssueDetail({
  viewerContextId,
  id,
  active,
  onBack,
}: {
  viewerContextId: string
  id: string
  active: boolean
  onBack?: () => void
}) {
  const buttonSize = useToolbarButtonSize()
  const query = useLinearIssue(viewerContextId, id, active)
  const start = useStartAgent(viewerContextId)
  const issue = query.data?.issue
  const mapping = query.data?.mapping
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 px-1.5">
        {onBack ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn("gap-0.5 px-1.5 text-primary", buttonSize && "h-11")}
            onClick={onBack}
          >
            <ChevronLeftIcon className="size-5" />
            Issues
          </Button>
        ) : null}
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sm font-semibold tabular-nums",
            !onBack && "pl-1.5"
          )}
        >
          {id}
        </span>
        {query.isFetching ? <Spinner size="xs" /> : null}
        {issue ? (
          <>
            <TitleTooltip
              title={
                mapping
                  ? `A new agent in ${mapping.cwd}, on the branch ${issue.branchName}`
                  : "Set a Smith project for this team in Settings → Linear"
              }
            >
              <Button
                type="button"
                size="sm"
                className={cn(buttonSize && "h-11")}
                disabled={start.isPending}
                onClick={() => start.mutate(issue.identifier)}
              >
                {start.isPending ? (
                  <Spinner size="xs" data-icon="inline-start" />
                ) : (
                  <BotIcon data-icon="inline-start" />
                )}
                Start agent
              </Button>
            </TitleTooltip>
            <TitleTooltip title="Open in Linear">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="Open in Linear"
                className={buttonSize}
                render={<a href={issue.url} target="_blank" rel="noreferrer" />}
              >
                <ExternalLinkIcon />
              </Button>
            </TitleTooltip>
          </>
        ) : null}
      </div>
      <div className="safe-scroll-end min-h-0 flex-1 overflow-y-auto">
        {query.isPending ? (
          <GitSectionNote className="px-4 py-3">
            <Spinner /> Loading issue…
          </GitSectionNote>
        ) : query.error && !issue ? (
          <GitSectionNote tone="destructive" className="px-4 py-3">
            {getErrorMessage(query.error, "Failed to load the issue")}
          </GitSectionNote>
        ) : issue ? (
          <article className="grid gap-3 px-4 pt-3 pb-4">
            <header className="grid gap-1.5">
              <h2 className="text-lg leading-6 font-semibold wrap-break-word">
                {issue.title}
              </h2>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {issue.state ? (
                  <span className="inline-flex h-5 items-center gap-1 rounded-full bg-muted px-2 font-medium text-foreground">
                    <LinearStateIcon state={issue.state} className="size-3" />
                    {issue.state.name}
                  </span>
                ) : null}
                {issue.priorityLabel && issue.priority > 0 ? (
                  <span>{issue.priorityLabel}</span>
                ) : null}
                {issue.assignee ? (
                  <span>· {issue.assignee.name}</span>
                ) : (
                  <span>· No assignee</span>
                )}
                {issue.delegate ? (
                  <span className="inline-flex items-center gap-0.5">
                    · <BotIcon className="size-3" /> {issue.delegate.name}
                  </span>
                ) : null}
                <span title={formatFullDate(issue.updatedAt)}>
                  · updated {ageText(issue.updatedAt)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {issue.team ? <span>{issue.team.name}</span> : null}
                {issue.project ? <span>{issue.project.name}</span> : null}
                {issue.labels.map((label) => (
                  <LabelDot key={label.name} label={label} />
                ))}
              </div>
              <div className="text-xs text-muted-foreground">
                {mapping ? (
                  <>
                    Smith project:{" "}
                    <span className="font-medium text-foreground">
                      {shortPath(mapping.cwd)}
                    </span>{" "}
                    · branch <code>{issue.branchName}</code>
                  </>
                ) : (
                  <>No Smith project is set for this issue's team.</>
                )}
              </div>
            </header>
            {issue.description.trim() ? (
              <MarkdownBlock
                className="[&>*>:first-child]:mt-0 [&>*>:last-child]:mb-0"
                text={issue.description}
              />
            ) : (
              <p className="text-sm text-muted-foreground italic">
                No description.
              </p>
            )}
            {issue.comments.length > 0 ? (
              <section className="mt-1 grid border-t border-border/60">
                <h3 className="pt-3 pb-1 text-xs font-semibold text-muted-foreground">
                  {issue.comments.length === 1
                    ? "1 Comment"
                    : `${issue.comments.length} Comments`}
                </h3>
                {issue.comments.map((comment) => (
                  <div
                    key={comment.id}
                    className="grid gap-1 border-b border-border/60 py-3 last:border-b-0"
                  >
                    <div className="flex items-baseline gap-2 text-xs">
                      <span className="font-semibold">
                        {comment.author || "Someone"}
                      </span>
                      <span
                        className="text-muted-foreground"
                        title={formatFullDate(comment.createdAt)}
                      >
                        {ageText(comment.createdAt)}
                      </span>
                    </div>
                    <MarkdownBlock
                      className="[&>*>:first-child]:mt-0 [&>*>:last-child]:mb-0"
                      text={comment.body}
                    />
                  </div>
                ))}
              </section>
            ) : null}
          </article>
        ) : null}
      </div>
    </div>
  )
}

function IssueList({
  viewerContextId,
  active,
  selected,
  onOpen,
}: {
  viewerContextId: string
  active: boolean
  selected: string | null
  onOpen: (id: string) => void
}) {
  const isMobile = useIsMobile()
  const buttonSize = useToolbarButtonSize()
  const status = useLinearStatus(viewerContextId)
  const directory = useLinearDirectory(viewerContextId, active)
  const [filters, setFilters] = React.useState<LinearIssueFilters>({
    scope: "mine",
    team: "",
    state: "open",
    q: "",
  })
  const [searchInput, setSearchInput] = React.useState("")
  React.useEffect(() => {
    const timer = window.setTimeout(
      () => setFilters((current) => ({ ...current, q: searchInput.trim() })),
      400
    )
    return () => window.clearTimeout(timer)
  }, [searchInput])
  const issues = useLinearIssues(viewerContextId, filters, active)
  const change = (next: Partial<LinearIssueFilters>) =>
    setFilters((current) => ({ ...current, ...next }))
  const teams = directory.data?.teams ?? []
  const team = teams.find((item) => item.id === filters.team)
  const noMe = !status.data?.me && filters.scope === "assigned"
  return (
    <section className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 items-center gap-1 px-2 pt-2 pb-1.5">
        <InputGroup className={cn("h-8 flex-1", isMobile && "h-11")}>
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            autoComplete="off"
            className="[&::-webkit-search-cancel-button]:appearance-none"
            aria-label="Search issues"
            placeholder="Search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && searchInput) {
                event.stopPropagation()
                setSearchInput("")
              }
            }}
          />
          {searchInput ? (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label="Clear the search"
                onClick={() => setSearchInput("")}
              >
                <XIcon />
              </InputGroupButton>
            </InputGroupAddon>
          ) : issues.isFetching ? (
            <InputGroupAddon align="inline-end">
              <Spinner size="xs" />
            </InputGroupAddon>
          ) : null}
        </InputGroup>
        <FilterMenu
          filters={filters}
          teams={teams}
          onChange={change}
          onRefresh={() => void issues.refetch()}
          urlKey={status.data?.workspace?.urlKey ?? ""}
          buttonClassName={buttonSize}
        />
      </div>
      <div className="flex shrink-0 flex-wrap gap-1 px-2 pb-1.5">
        <span className="inline-flex h-6 items-center px-1 text-xs font-semibold text-muted-foreground">
          {SCOPES.find((scope) => scope.value === filters.scope)?.label}
        </span>
        {team ? (
          <FilterToken onRemove={() => change({ team: "" })}>
            {team.key}
          </FilterToken>
        ) : null}
        {filters.state !== "open" ? (
          <FilterToken onRemove={() => change({ state: "open" })}>
            {stateFilterLabel(filters.state)}
          </FilterToken>
        ) : null}
      </div>
      <div
        className={cn(
          "safe-scroll-end min-h-0 flex-1 overflow-y-auto px-1 pb-2 transition-opacity",
          issues.isPlaceholderData && "opacity-50"
        )}
      >
        {noMe ? (
          <GitSectionNote className="px-2 py-2">
            Choose yourself under Settings → Linear → You in Linear.
          </GitSectionNote>
        ) : null}
        {issues.isPending ? (
          <GitSectionNote className="px-2 py-2">
            <Spinner /> Loading issues…
          </GitSectionNote>
        ) : issues.error && !issues.data ? (
          <GitSectionNote tone="destructive" className="px-2 py-2">
            {getErrorMessage(issues.error, "Failed to load issues")}
          </GitSectionNote>
        ) : issues.data && issues.data.length > 0 ? (
          issues.data.map((issue) => (
            <IssueRow
              key={issue.id}
              issue={issue}
              selected={selected === issue.identifier}
              appUserId={status.data?.appUser?.id}
              onOpen={() => onOpen(issue.identifier)}
            />
          ))
        ) : (
          <EmptyState
            icon={filters.q ? <SearchIcon /> : <InboxIcon />}
            title={filters.q ? `No Results for “${filters.q}”` : "No Issues"}
            description={
              filters.scope === "mine" && !status.data?.me
                ? "My issues shows the issues delegated to Smith. Choose yourself under Settings → Linear to see yours too."
                : "No issues match the filter."
            }
          />
        )}
      </div>
    </section>
  )
}

export { LinearMarkIcon }

export function LinearPanel({
  viewerContextId,
  active,
}: {
  viewerContextId: string
  active: boolean
}) {
  const status = useLinearStatus(viewerContextId)
  const [openId, setOpenId] = React.useState<string | null>(null)
  const { ref, width } = useElementWidth()
  const split = width >= SPLIT_VIEW_MIN_WIDTH

  let content: React.ReactNode
  if (status.isPending) {
    content = (
      <GitSectionNote className="px-3 py-2.5">
        <Spinner /> Loading Linear…
      </GitSectionNote>
    )
  } else if (!status.data?.connected) {
    content = (
      <EmptyState
        icon={<LinearMarkIcon />}
        title="Linear Is Not Connected"
        description={
          status.error
            ? getErrorMessage(status.error, "Linear is not available")
            : "Connect Smith to your Linear workspace in Settings."
        }
        action={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              emitSmithEvent("smith:open-agent-settings", { page: "linear" })
            }
          >
            <SettingsIcon data-icon="inline-start" />
            Open Settings
          </Button>
        }
      />
    )
  } else {
    const list = (
      <IssueList
        viewerContextId={viewerContextId}
        active={active}
        selected={split ? openId : null}
        onOpen={setOpenId}
      />
    )
    const detail = openId ? (
      <IssueDetail
        key={openId}
        viewerContextId={viewerContextId}
        id={openId}
        active={active}
        onBack={split ? undefined : () => setOpenId(null)}
      />
    ) : null
    content = split ? (
      <div className="flex h-full min-h-0">
        <div className="h-full w-[clamp(260px,38%,380px)] shrink-0 border-r border-border/60">
          {list}
        </div>
        <div className="h-full min-w-0 flex-1">
          {detail ?? (
            <EmptyState
              icon={<LinearMarkIcon />}
              title="No Issue Selected"
              description="Choose an issue in the list."
            />
          )}
        </div>
      </div>
    ) : (
      <>
        <div className={cn("h-full", detail && "hidden")}>{list}</div>
        {detail}
      </>
    )
  }
  return (
    <div ref={ref} className="h-full min-h-0">
      {content}
    </div>
  )
}
