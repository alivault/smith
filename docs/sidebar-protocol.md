# Sidebar operations and `ui_show`

For clients of the Smith server (the web and the iOS app). The server code is
in `apps/smith/server/src/services/sidebar.ts`.

## `POST /api/sidebar/action`

One operation on the shared sidebar state of a machine. The agent tool
`sidebar` and `smith project …` / `smith open` use it.

Body: `{ action, machine?, path?, agent?, to?, before?, after?, top?, bottom?, open?, cwd? }`

- `action`: `list`, `add`, `remove`, `move`, `collapse`, `expand`, `pin`,
  `unpin`, or `show`.
- `machine`: another machine of the hub (label or ID). The hub sends the
  operation to that machine.
- `path`: a project folder (absolute, `~/…`, from `cwd`), or the folder name of
  a listed project. `to` is a place from 1.
- Each change reads the shared state and changes only its own entry, so the
  changes of other devices stay. Each change sends the `sidebar_state` event
  (with `clientId: ""`), as `POST /api/sidebar-state` does.
- `remove` is "Remove from List": it deletes no files and no agents.

## `ui_show` event

`show` asks the open clients to show an agent or a project. The hub sends the
event on its window stream, **`GET /api/machines/events`**, next to the
`machines` events. It is not on `/events`, so a reconnect does not replay it.

```json
{
  "type": "ui_show",
  "id": "5c0f…",
  "machineId": "local",
  "project": "/Users/me/code/app",
  "agentId": "s12"
}
```

- `id`: one for each call. Follow each ID one time.
- `machineId`: the machine of the agent or project (`local` is the hub).
- `agentId` (optional): open this agent on that machine.
- `project` (optional): the sidebar project. With `agentId`, it is the agent's
  project (only when it is in the sidebar). Without `agentId`, show
  the project in the way of the client (see below).
- The result of `show` gives `clients`: the number of open window streams that
  got the event.

### What the web does

`features/smith/ui-show.ts` and `ui-show-follower.tsx`: with `agentId`, the
route goes to that agent (on its machine). With only `project`, the New agent
page of that machine opens with the project chosen, because the sidebar has no
projects.

### What the iPhone app does

With `agentId`, it opens that agent. With only `project`, it goes back to the
list, expands the project's section of that machine, scrolls to it, and
highlights it for a moment. The code is on the `ios-list` branch.
