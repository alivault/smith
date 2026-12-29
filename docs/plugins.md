# Smith plugins

Smith has first-party plugins inside the server and an isolated public API for
external plugins.

## Built-in plugins

The built-in plugins are compiled into Smith. They contribute through
`server/src/plugins/contract.ts`: extensions (tools, tasks, hooks), Agent-panel
state, agent features, commands, configuration, background work, and HTTP
routes. The host answers a route of a plugin that is off with 404
(`The Git plugin is off.`).

The host owns the registries. A plugin receives scoped services rather than
the Harness, Smith's service locator, or its filesystem. The import guard in
`server/test/plugin-boundary.test.ts` keeps built-in plugin code inside the
plugin layer.

Enable or disable built-in plugins in **Settings → Agent → Plugins**, or with:

```
GET  /api/plugins
POST /api/plugins/<id>/enabled   { "enabled": false }
```

Changes apply when Smith starts again.

Built-in plugins are on by default. External plugins are off until you turn
them on.

### Views in the web client

The web part of a built-in plugin is in `src/features/smith/plugins/` and
contributes through `contract.ts` there:

- `rightSidebarTab`: a tab. It can show a live value after its title
  (`Extra`), go before Smith's own tools (`leading`), and always be in the tab
  row of the phone (`fixedOnPhone`).
- `rightSidebarDocument`: a kind of document tab, for example a commit diff.
  A tab opens one with `onOpenDocument`.
- `toolRenderer`: how a tool call looks in the conversation.
- `projectsColumn`: a place in the rows of the Projects page. The page says
  when to load the facts of the projects of a machine, and keeps them; the
  plugin asks its own server part, draws the cell (nothing when nothing needs
  a look), and gives the text for the open row and the search.

A view asks the app for things outside its tab with events
(`agent/events.ts`), and does not reach into the app shell:

- `smith:show-message`: show the message of a history entry, also when it is
  not loaded. For an entry of a tool result, this is the tool call.
- `smith:add-images`: attach image files to the message that the user writes.
- `smith:open-agent`: show another agent.

A view shows only when the server names its feature (by default the plugin
ID). The features are in the manifest and in the machine list, also for the
hub's own machine. A view that Smith had before it was a plugin also has a
`featureMarker`: a feature that each server with the plugin names, also while
the plugin is off. A server without the marker is older, so the view shows.

### The Images plugin

The Images tab lists the images of an agent and its subagents, by the message
that they were made for. The server part (`server/src/plugins/builtin/images.ts`)
answers `GET /api/plugins/images/list` in pages and `POST /api/plugins/images/star`.
The list comes from an index of metadata (`<data>/image-index.sqlite`,
`services/image-index.ts`), which fills when a conversation is first listed. You
can delete it: Smith makes it again. Stars are a document of the conversation.
Thumbnails come from the image route (`?size=thumb`, `services/thumbnails.ts`)
and stay in `<data>/thumbnails` (at most 128 MB).

### The Git plugin

The Git plugin has the Changes tab (with the history at the bottom, until the
user opens the History tab), the commit diffs, and the
git actions (commit, push, pull, fetch, stage, discard) with their
`/api/git-*` routes, and the Git column of the Projects page. While it is off, stored layouts keep its tabs, so they
come back with it. Smith itself keeps what works without it: worktrees, the
branch in the header (`/api/git-status`), and the branch picker of a new
agent (`/api/git-changes?gitScope=branches`, `/api/git-checkout`).

## External plugins

Each external plugin runs in its own Node process under Node's permission
model and talks to Smith over a versioned, JSON-only IPC protocol. This limits
what a plugin can reach, but Node does not promise that its permission model
stops malicious code. Turn on only plugins that you trust.

When an external plugin cannot load, Smith starts without it. The log and
**Settings → Agent → Plugins** show the reason.

### Install

Put a folder in the Smith data directory:

```
<data>/plugins/<id>/
  plugin.json
  index.mjs
```

The folder name must equal the plugin `id`. Each machine has its own data
directory, so installation is per machine. Discovery reads only `plugin.json`;
plugin code runs only when the plugin is enabled and Smith loads it. Disabled
plugins are never spawned.

### `plugin.json`

```json
{
  "id": "example",
  "title": "Example",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "index.mjs",
  "configuration": [
    {
      "key": "prefix",
      "title": "Prefix",
      "description": "Text put before every answer.",
      "type": "string",
      "default": ""
    }
  ]
}
```

`apiVersion` is the public plugin API version. This Smith supports version `1`.
A plugin that asks for another version is ignored with a warning; its code is
not run.

`entry` must be a relative path inside the plugin folder.

Configuration fields are stored by the host, validated by the host, and passed
to the plugin on every call. Supported field types are `boolean`, `number`,
`string`, and `text`. Number fields may have `minimum` and `maximum`. String
and text fields may have a `pattern`, a regular expression that the whole value
must match, and a `patternMessage` for the error shown when it does not.

### Module contract

The entry module exports a default object with `tools` and `commands`:

```js
import { writeFile } from "node:fs/promises"

export default {
  tools: [
    {
      name: "example_echo",
      description: "Echo text from an external plugin.",
      parameters: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
      // "safe" lets a read-only tool rerun after a restart; the default is
      // "unsafe".
      replay: "safe",
      async execute(args, context) {
        return {
          text: `${context.config.prefix ?? ""}${args.text}`,
          details: { plugin: "example" },
        }
      },
    },
  ],
  commands: [
    {
      name: "read",
      readOnly: true,
      async run(input, context) {
        return { echo: input.body.value ?? null }
      },
    },
    {
      name: "save",
      readOnly: false,
      async run(input, context) {
        const text = String(input.body.text ?? "")
        await writeFile(`${context.dataDir}/saved.txt`, text)
        return { saved: text.length }
      },
    },
  ],
}
```

Tool names match `^[a-z][a-z0-9_]*$`. Command names match
`^[a-z][a-z0-9-]*$`. Names must be unique within a plugin. A tool name that
is already registered by another extension makes the plugin fail to load.

`parameters` is a JSON Schema object. The model sees it as the tool's schema,
and the Harness validates arguments before `execute` is called.

`execute` returns `{ text: string, isError?: boolean, details?: JSON }`.
`details` is optional JSON shown with the tool result.

`run` returns any JSON value. A thrown error becomes a failed command.

#### Tool context

```ts
{
  cwd: string
  conversationId: string
  config: Readonly<Record<string, unknown>>
  dataDir: string
}
```

`cwd` is the agent's working directory. `dataDir` is the plugin's own
read/write directory.

#### Command context

Command input is:

```ts
{
  agentId: string
  conversationId: string
  body: Record<string, unknown>
}
```

The context has `config` and `dataDir`.

Read-only commands can be called with `GET /api/plugins/<id>/<command>` and
their query string as `body`. Other commands use POST:

```
POST /api/plugins/<id>/<command>?agent=<agent id>
Content-Type: application/json

{ ...body }
```

### Isolation and capabilities

The worker process is granted:

- read access to its plugin folder;
- read and write access to `<data>/plugin-data/<id>/`;
- the host-owned plugin IPC channel.

It is not granted network access, child processes, worker threads, or FFI.
Smith gives it no environment variables, and the bootstrap disables
the functions that Node's permission model leaves open: signals
(`process.kill`), the debugger of other processes, process priority, and V8
flags. The process has a 256 MiB heap
limit. A tool call has 120 seconds and a command 60 seconds; a worker that
misses the limit is stopped.

The worker never receives the Harness, the durability store, Smith's data
directory beyond its own plugin data directory, provider credentials, or
other plugins' data.

The host validates every declaration and IPC result. Results travel as JSON.
Tool names, command names, configuration fields, and JSON schemas are checked
before the plugin is installed.

### Configuration API

The catalog includes each plugin's configuration field definitions and current
values:

```
GET /api/plugins
POST /api/plugins/<id>/config
Content-Type: application/json

{ "values": { "prefix": ">" } }
```

The host rejects unknown keys, wrong types, and numbers outside the declared
range. Configured values reach the running plugin on its next tool or command
call.

### Current public scope

Version 1 exposes tools, commands, and host-owned configuration. Built-in
plugins additionally contribute Agent-panel state, agent lifecycle features,
and display UI through the internal first-party contract. External plugins do
not get arbitrary React or main-page DOM access; those contributions will be
added to the public protocol only as declarative or sandboxed capabilities.
