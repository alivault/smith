import { type FacetSelf, type SessionId } from "@earendil-works/pi-roam/v1"
import {
  command,
  plugin,
  TaskAltIcon,
  useAction,
  useCommand,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import {
  sidePart,
  type SideCommandsProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useState } from "react"
import { smith } from "../plugin.ts"
import { type Change, type Item, limit, Todos } from "./contract.ts"
import { PaneHeader, PaneNotice, PaneError } from "../agent/pane-parts.tsx"
import { Button } from "../ui/button.tsx"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleIcon,
  PlusIcon,
  XIcon,
  ListTodoIcon,
} from "../ui/icons.ts"
import { Input } from "../ui/input.tsx"

const labels = smith.messages(
  { en: { title: "Todos", open: "Open todos" } },
  "todos"
)
const token = plugin(smith.name).sidePart<undefined>("todos")
const openTodos = {
  id: smith.id("open-todos"),
  title: labels.message("open"),
  icon: TaskAltIcon,
}

function Commands({ open }: SideCommandsProps<undefined>) {
  useCommand(openTodos, () => open())
  return null
}

export function registerTodos(self: FacetSelf) {
  command(self, openTodos)
  return {
    translations: labels.translations,
    part: sidePart({
      token,
      title: labels.message("title"),
      icon: TaskAltIcon,
      commands: Commands,
      component: Pane,
    }),
  }
}

function Pane({ session }: SidePartProps<undefined>) {
  return <Checklist key={session} session={session} />
}

function Status({ status }: { status: Item["status"] }) {
  const Icon = {
    pending: CircleIcon,
    blocked: CircleAlertIcon,
    done: CircleCheckIcon,
    active: CircleDotIcon,
  }[status]
  return (
    <Icon
      aria-hidden="true"
      className={cn(
        "pointer-events-none size-4 rounded-full peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary",
        {
          pending: "text-muted-foreground",
          blocked: "text-destructive",
          done: "text-emerald-600 dark:text-emerald-400",
          active: "text-amber-600 dark:text-amber-400",
        }[status]
      )}
    />
  )
}
const read = ["items"] as const
function Checklist({ session }: { session: SessionId }) {
  const hold = useHeld(Todos, { session }, read)
  const [text, setText] = useState("")
  const send = hold.kind === "ready" ? hold.held.can.send : undefined
  const action = useAction(send)
  if (hold.kind === "failed") return <PaneError text={hold.error} />
  if (hold.kind === "loading")
    return <PaneNotice loading>Loading todos…</PaneNotice>
  if (hold.kind !== "ready" || !hold.held.data.items)
    return <PaneNotice>Todos are unavailable.</PaneNotice>
  const items = hold.held.data.items
  const done = items.filter((item) => item.status === "done").length
  const change = async (value: Change) => {
    if (!send || action.pending) return false
    return (await action.run((ctx) => send.change(value, ctx))).kind === "done"
  }
  return (
    <TooltipProvider>
      <section
        data-smith-ui=""
        className="box-border h-full min-h-0 min-w-0 flex-1 overflow-y-auto font-sans text-sm [overflow-wrap:anywhere] text-foreground"
        aria-label="Session todos"
      >
        <PaneHeader>
          <strong
            className="flex items-center gap-2 font-medium text-foreground"
            aria-live="polite"
          >
            <ListTodoIcon
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            {done} of {items.length} done
          </strong>
          {send && done > 0 && (
            <Button
              variant="ghost"
              size="xs"
              className="h-auto min-h-7 max-w-full [overflow-wrap:anywhere] whitespace-normal pointer-coarse:min-h-11"
              type="button"
              disabled={action.pending}
              onClick={() => void change({ op: "clear", scope: "done" })}
            >
              Clear done
            </Button>
          )}
        </PaneHeader>
        {items.length > 0 && (
          <div className="px-3.5 pt-2.5">
            <div
              role="progressbar"
              aria-label="Progress"
              aria-valuenow={done}
              aria-valuemin={0}
              aria-valuemax={items.length}
              className="h-1 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${(done * 100) / items.length}%` }}
              />
            </div>
          </div>
        )}
        {send && items.length < limit && (
          <form
            className="m-0 flex items-center gap-1.5 px-3.5 pt-3"
            onSubmit={async (event) => {
              event.preventDefault()
              if (
                text.trim() &&
                (await change({ op: "add", text: text.trim() }))
              )
                setText("")
            }}
          >
            <Input
              className="min-w-0 flex-1 pointer-coarse:h-11 pointer-coarse:text-base"
              type="text"
              readOnly={action.pending}
              aria-busy={action.pending}
              aria-label="New todo"
              placeholder="Add a todo…"
              value={text}
              maxLength={300}
              onChange={(event) => setText(event.target.value)}
            />
            <Button
              type="submit"
              size="sm"
              className="h-8 cursor-pointer pointer-coarse:h-11"
              disabled={action.pending || !text.trim()}
            >
              <PlusIcon aria-hidden="true" />
              Add
            </Button>
          </form>
        )}
        <PaneError text={action.error} />
        {!items.length && (
          <PaneNotice>
            The agent’s plan for this session will appear here.
          </PaneNotice>
        )}
        <ul className="m-0 flex list-none flex-col gap-0.5 p-2">
          {items.map((item) => (
            <li
              className="group/row flex items-start gap-1.5 rounded-md px-1 py-1 text-sm focus-within:bg-muted/50 hover:bg-muted/50"
              key={item.id}
              data-status={item.status}
            >
              <label
                className={cn(
                  "box-border flex min-w-0 flex-1 items-start gap-2 px-0.5 py-0.5 pointer-coarse:min-h-11 pointer-coarse:py-3",
                  send && !action.pending && "cursor-pointer"
                )}
              >
                <span className="relative mt-0.5 flex size-4 shrink-0">
                  <input
                    className="peer absolute inset-0 m-0 size-4 cursor-pointer opacity-0 disabled:cursor-default"
                    type="checkbox"
                    checked={item.status === "done"}
                    disabled={!send || action.pending}
                    onChange={(event) =>
                      void change({
                        op: "update",
                        id: item.id,
                        status: event.target.checked ? "done" : "pending",
                      })
                    }
                  />
                  <Status status={item.status} />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block",
                      item.status === "done" &&
                        "text-muted-foreground line-through",
                      item.status === "active" && "font-medium"
                    )}
                  >
                    {item.text}
                  </span>
                  {item.status === "active" && (
                    <strong className="block text-xs font-medium text-muted-foreground">
                      In progress
                    </strong>
                  )}
                  {item.status === "blocked" && (
                    <strong className="block text-xs font-medium text-destructive">
                      Blocked
                    </strong>
                  )}
                  {item.note && (
                    <small className="mt-0.5 block text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                      {item.note}
                    </small>
                  )}
                </span>
              </label>
              {send && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="cursor-pointer group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:text-destructive focus-visible:opacity-100 pointer-coarse:size-11 [@media(hover:hover)_and_(pointer:fine)]:opacity-0"
                        type="button"
                        disabled={action.pending}
                        aria-label={`Remove ${item.text}`}
                        onClick={() =>
                          void change({ op: "remove", id: item.id })
                        }
                      />
                    }
                  >
                    <XIcon aria-hidden="true" className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>Remove item</TooltipContent>
                </Tooltip>
              )}
            </li>
          ))}
        </ul>
      </section>
    </TooltipProvider>
  )
}
