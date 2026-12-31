# Smith plugins

Smith has first-party plugins inside the server and an isolated public API for
your own (external) plugins: a tab with your page, tools for agents, or both.

The fast way: ask an agent, for example "make a plugin that tracks my habits".
It writes the files, Smith shows you a button to turn the plugin on, and each
change shows in the open tab when the agent saves it.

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

Built-in plugins change when Smith starts again, external plugins at once.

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

The Images tab shows the images of an agent and its subagents, one turn at a
time. The server part (`server/src/plugins/builtin/images.ts`) answers
`GET /api/plugins/images/turns` (the turns that have images),
`GET /api/plugins/images/list` (the images, in pages; `request` for one turn)
and `POST /api/plugins/images/star`.
The list comes from an index of metadata (`<data>/image-index.sqlite`,
`services/image-index.ts`), which fills when a conversation is first listed. You
can delete it: Smith makes it again. Stars are a document of the conversation.
Thumbnails come from the image route (`?size=thumb`, `services/thumbnails.ts`)
and stay in `<data>/thumbnails` (at most 128 MB).

### The Git plugin

The Git plugin has the Changes tab, the History tab, the commit diffs, and the
git actions (commit, push, pull, fetch, stage, discard) with their
`/api/git-*` routes. While it is off, stored layouts keep its tabs, so they
come back with it. Smith itself keeps what works without it: worktrees, the
branch in the header (`/api/git-status`), and the branch picker of a new
agent (`/api/git-changes?gitScope=branches`, `/api/git-checkout`).

## External plugins

Each external plugin runs in its own Node process under Node's permission
model and talks to Smith over a versioned, JSON-only IPC protocol. This limits
what a plugin can reach, but Node does not promise that its permission model
stops malicious code. Turn on only plugins that you trust.

When an external plugin cannot load, Smith runs without it. The log and
**Settings → Agent → Plugins** show the reason.

### Live changes

Smith follows the plugin folders. After a saved change:

- New code starts in a new process, and takes over when it is ready. Calls that
  run end in the old process. If the new code does not load, the last version
  that worked stays, and the tab shows the error.
- A changed page loads again in the open tab. A file that only the page uses
  does not start the code again.
- Files and folders whose name starts with a dot do not count.

### Install

Put a folder in the Smith data directory:

```
<data>/plugins/<id>/
  plugin.json
  index.mjs         tools and commands (optional)
  page/index.html   the tab (optional)
  page/icon.svg     the icon of the tab (optional)
```

The folder name must equal the plugin `id`. Each machine has its own data
directory, so installation is per machine. Discovery reads only `plugin.json`;
plugin code runs only when the plugin is on.

### `plugin.json`

```json
{
  "id": "example",
  "title": "Example",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "index.mjs",
  "tab": { "page": "page/index.html", "icon": "page/icon.svg" },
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

A plugin needs an `entry`, a `tab`, or both. All paths are relative and inside
the plugin folder. The icon is an SVG of 24 × 24; only its shape counts, because
Smith gives it the color of the tab.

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

### The page

The page is plain HTML with its own files next to it. Smith serves the folder of
the page and puts `window.smith` in it before the first script:

```js
const items = await smith.run("add", { name: "Read" }) // a command; throws its error
const stop = smith.onChange(load) // data changed, also by an agent
smith.context // { agentId, cwd, colorMode }
smith.onContext((context) => {})
```

`onChange` fires after each command that is not `readOnly`, each tool that is not
`replay: "safe"`, and each change of the configuration.

The colors of the theme are CSS variables on `<html>`: `--background`,
`--foreground`, `--card`, `--card-foreground`, `--muted`, `--muted-foreground`,
`--border`, `--primary`, `--primary-foreground`, `--primary-text`, `--hover`,
`--sidebar-accent`, `--success`, `--warning`, `--danger`. They change with the
theme. `data-color-mode` is `light` or `dark`.

The page runs in a sandbox with an origin of its own:

- no network, also not to Smith; only files of its own folder load;
- no cookies and no `localStorage`: keep data with a command;
- links to websites open in the browser, and a page that leaves its address loads
  again.

Errors of the page go to Smith, so the agent that writes it can read them.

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

Version 1 has tabs, tools, commands, and configuration. Built-in plugins also
contribute Agent-panel state, agent lifecycle features, and tool views through
the internal first-party contract. External plugins get no React and no access to
the page of Smith.
