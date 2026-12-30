import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  BroomIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleIcon,
  ListTodoIcon,
  PlusIcon,
  XIcon,
} from "lucide-react"

import { Plan, PlanStep } from "@/components/ai-elements/plan"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  agentExtensionsQueryKey,
  postAgentJson,
  useAgentExtensions,
  type AgentExtensionState,
} from "@/features/smith/agent/agent-extensions"
import {
  errorText,
  FADE_UNDER_ACTIONS,
  IconAction,
  REVEAL_ON_HOVER,
} from "@/features/smith/agent/shared"
import type {
  RightSidebarPluginProps,
  SmithWebPlugin,
} from "@/features/smith/plugins/contract"
import { toolDetails } from "@/features/smith/tool-renderers/registry"
import { toast } from "@/lib/smith/toast"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

export type TodoStatus = "pending" | "active" | "done" | "blocked"
export type TodoItem = {
  id: string
  text: string
  status: TodoStatus
  note?: string
}

const STATUS_LABEL: Record<TodoStatus, string> = {
  pending: "To do",
  active: "In progress",
  done: "Done",
  blocked: "Blocked",
}

function StatusIcon({ status }: { status: TodoStatus }) {
  switch (status) {
    case "done":
      return <CircleCheckIcon className="size-4 text-emerald-600" />
    case "active":
      return <CircleDotIcon className="size-4 text-amber-500" />
    case "blocked":
      return <CircleAlertIcon className="size-4 text-destructive" />
    default:
      return <CircleIcon className="size-4 text-muted-foreground" />
  }
}

function StatusMenu({
  item,
  onChange,
}: {
  item: TodoItem
  onChange: (change: Record<string, unknown>) => void
}) {
  return (
    <DropdownMenu>
      <TitleTooltip title={`${STATUS_LABEL[item.status]}. Change status`}>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Status: ${STATUS_LABEL[item.status]}`}
              className="-my-1"
            />
          }
        >
          <StatusIcon status={item.status} />
        </DropdownMenuTrigger>
      </TitleTooltip>
      <DropdownMenuContent align="start" className="w-40">
        <DropdownMenuRadioGroup
          value={item.status}
          onValueChange={(status) =>
            onChange({ op: "update", id: item.id, status })
          }
        >
          {(Object.keys(STATUS_LABEL) as Array<TodoStatus>).map((status) => (
            <DropdownMenuRadioItem key={status} value={status} closeOnClick>
              <StatusIcon status={status} />
              {STATUS_LABEL[status]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function TodoList({
  items,
  onChange,
}: {
  items: Array<TodoItem>
  onChange?: (change: Record<string, unknown>) => void
}) {
  return (
    <ul className="space-y-0.5">
      {items.map((item) => (
        <li
          key={item.id}
          className="group/row relative flex items-start gap-1.5 rounded-md px-1 py-1 text-sm hover:bg-muted/50"
        >
          {onChange ? (
            <StatusMenu item={item} onChange={onChange} />
          ) : (
            <span
              className="mt-0.5 shrink-0"
              aria-label={STATUS_LABEL[item.status]}
            >
              <StatusIcon status={item.status} />
            </span>
          )}
          <span className={cn("min-w-0 flex-1", onChange && "pt-0.5")}>
            <span
              style={
                onChange
                  ? ({ "--actions-width": "1.75rem" } as React.CSSProperties)
                  : undefined
              }
              className={cn(
                "block",
                onChange && FADE_UNDER_ACTIONS,
                item.status === "done" && "text-muted-foreground line-through",
                item.status === "active" && "font-medium"
              )}
            >
              {item.text}
            </span>
            {item.note ? (
              <span className="block text-xs text-muted-foreground">
                {item.note}
              </span>
            ) : null}
          </span>
          {onChange ? (
            <IconAction
              label="Remove item"
              icon={<XIcon />}
              tone="destructive"
              className={cn(
                "absolute top-0 right-1 group-focus-within/row:opacity-100",
                REVEAL_ON_HOVER
              )}
              onClick={() => onChange({ op: "remove", id: item.id })}
            />
          ) : null}
        </li>
      ))}
    </ul>
  )
}

function todoItemsFrom(state: AgentExtensionState | undefined) {
  const todo = state?.todo as { items?: Array<TodoItem> } | undefined
  return todo?.items ?? []
}

/** The change applied on the client, as the server does it in `applyTodo`. */
function applyTodoChange(
  items: Array<TodoItem>,
  body: Record<string, unknown>
): Array<TodoItem> {
  switch (body.op) {
    case "add": {
      const text = typeof body.text === "string" ? body.text.trim() : ""
      if (!text) return items
      return [
        ...items,
        { id: `pending-${Date.now()}`, text, status: "pending" },
      ]
    }
    case "update": {
      const status = body.status as TodoStatus | undefined
      return items.map((item) => {
        if (item.id === body.id)
          return { ...item, ...(status ? { status } : {}) }
        if (status === "active" && item.status === "active")
          return { ...item, status: "pending" }
        return item
      })
    }
    case "remove":
      return items.filter((item) => item.id !== body.id)
    case "clear":
      return body.scope === "all"
        ? []
        : items.filter((item) => item.status !== "done")
    default:
      return items
  }
}

function withTodoItems(
  state: AgentExtensionState | undefined,
  items: Array<TodoItem>
): AgentExtensionState {
  const todo = (state?.todo ?? {}) as Record<string, unknown>
  return { ...state, todo: { ...todo, items } }
}

/** Sends a plan change, and shows it at once. A failed change rolls back. */
function useTodoChange(viewerContextId: string, agentId: string | undefined) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const queryKey = agentExtensionsQueryKey(viewerContextId, agentId ?? "")
  return (body: Record<string, unknown>) => {
    if (!agentId) return
    void queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData<AgentExtensionState>(queryKey, (state) =>
      withTodoItems(state, applyTodoChange(todoItemsFrom(state), body))
    )
    void postAgentJson<{ items: Array<TodoItem> }>(
      machineId,
      viewerContextId,
      agentId,
      "/api/agent/todo",
      body
    )
      .catch((error: unknown) => toast.error(errorText(error)))
      .finally(() => queryClient.invalidateQueries({ queryKey }))
  }
}

function TodoPanel({
  agentId,
  active,
  viewerContextId,
}: RightSidebarPluginProps) {
  const query = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  )
  const items = todoItemsFrom(query.data)
  const [text, setText] = React.useState("")
  const change = useTodoChange(viewerContextId, agentId)
  const done = items.filter((item) => item.status === "done").length
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-2">
        <ListTodoIcon
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
        <h2 className="text-sm font-medium">Todo</h2>
        {items.length > 0 ? (
          <span className="text-xs text-muted-foreground">
            {done} of {items.length} done
          </span>
        ) : null}
        {done > 0 ? (
          <IconAction
            className="ml-auto"
            label="Remove done items"
            icon={<BroomIcon />}
            onClick={() => change({ op: "clear", scope: "done" })}
          />
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {items.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            No todo items yet. Add one below, or ask the agent to plan its work.
          </p>
        ) : (
          <TodoList items={items} onChange={change} />
        )}
      </div>
      <form
        className="flex shrink-0 items-center gap-1.5 border-t border-border/60 px-3 py-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!text.trim()) return
          change({ op: "add", text })
          setText("")
        }}
      >
        <PlusIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="New todo"
          aria-label="New todo item"
          className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </form>
    </div>
  )
}

export const todoWebPlugin: SmithWebPlugin = {
  id: "todo",
  contribute(contributions) {
    contributions.rightSidebarTab({
      id: "plugin:todo",
      title: "Todo",
      keywords: ["tasks", "checklist"],
      icon: <ListTodoIcon />,
      requiresAgent: true,
      Component: TodoPanel,
    })

    contributions.toolRenderer("todo", {
      summary(block) {
        const items = toolDetails<{ items: Array<TodoItem> }>(block).items
        if (!items) return undefined
        const done = items.filter((item) => item.status === "done").length
        const active = items.find((item) => item.status === "active")
        return `${done} of ${items.length} done${active ? ` · ${active.text}` : ""}`
      },
      Body({ block }) {
        const items = toolDetails<{ items: Array<TodoItem> }>(block).items ?? []
        if (items.length === 0)
          return (
            <div className="text-sm text-muted-foreground">
              {block.output || "The plan is empty."}
            </div>
          )
        return (
          <Plan>
            {items.map((item) => (
              <PlanStep
                key={item.id}
                title={item.text}
                note={item.note}
                label={STATUS_LABEL[item.status]}
                icon={<StatusIcon status={item.status} />}
                done={item.status === "done"}
                active={item.status === "active"}
              />
            ))}
          </Plan>
        )
      },
    })
  },
}
