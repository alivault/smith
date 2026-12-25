import { createHash } from "node:crypto"
import { copyFileSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// Distribution-only patches: shell identity and the local owner CLI.
// Remove when Roam exposes pre-login and installable-app identity as configuration.
export const supported = "1.11.0"
export const assets = [
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "favicon.svg",
]

export function replaceOnce(text, from, to, file) {
  const first = text.indexOf(from)
  if (first === -1 || text.indexOf(from, first + 1) !== -1)
    throw new Error(
      `Smith Next: review the Roam ${supported} patch for ${file}: expected one ${JSON.stringify(from)}`
    )
  return text.slice(0, first) + to + text.slice(first + from.length)
}

export function brand(root, patch) {
  settings(root, patch)
  vocabularies(root, patch)
  // The published CLI executes the bundle, not dist/src/server.js. The base
  // web entry loads compiled JS; built-in plugin facets are built from source.
  const title = ["<title>Pi Roam</title>", "<title>Smith</title>"]
  const icon = 'shown3("/icons/icon-512.png","icons/icon-512.png","image/png")'
  patch("dist/main.js", [
    title,
    [
      'name="apple-mobile-web-app-title" content="Pi Roam"',
      'name="apple-mobile-web-app-title" content="Smith"',
    ],
    ["/manifest.webmanifest?v=3", "/manifest.webmanifest?v=smith1"],
    [icon, `${icon},${icon.replaceAll("icon-512", "icon-maskable-512")}`],
  ])
  const manifestPath = join(root, "src/web/public/manifest.webmanifest")
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  const maskable = manifest.icons.find((icon) => icon.purpose === "maskable")
  if (maskable?.src !== "/icons/icon-512.png")
    throw new Error("Review Smith maskable icon patch")
  maskable.src = "/icons/icon-maskable-512.png"
  Object.assign(manifest, {
    name: "Smith",
    short_name: "Smith",
    description: "A workspace for coding agents",
    theme_color: "#0a0a0a",
    background_color: "#0a0a0a",
  })
  writeFileSync(manifestPath, JSON.stringify(manifest))
  for (const name of assets)
    copyFileSync(
      new URL(name, import.meta.url),
      join(root, "src/web/public/icons", name)
    )
  const mask = readFileSync(new URL("./favicon.svg", import.meta.url)).toString(
    "base64"
  )
  const login = readFileSync(
    new URL("./login.css", import.meta.url),
    "utf8"
  ).replace("/icons/favicon.svg", `data:image/svg+xml;base64,${mask}`)
  // Prefix before upstream's own empty-state rule, which only sets padding.
  const anchor = ".pi-roam-signed-out,"
  patch("dist/src/web/page.css", [[anchor, login + "\n" + anchor]])
  patch("dist/src/web/messages.js", [
    ['signedOut: "Signed out"', 'signedOut: "Sign in to Smith"'],
    [
      "Open a sign-in link to use Pi here.",
      "On a signed-in device, open Your settings → Sign-ins and security → Sign in another device. Scan the QR code or open the one-time link here.",
    ],
    [
      "On the computer Pi runs on, the pi-roam command prints the owner's sign-in link.",
      "First sign-in? Run the command on the computer hosting Smith, then open the link it prints.",
    ],
    [
      "This browser is too old for Pi Roam",
      "This browser is too old for Smith",
    ],
    ["Open Pi Roam in a current", "Open Smith in a current"],
    ["Pi's page couldn't load its frame", "Smith could not load the workspace"],
    [
      "On the computer Pi runs on, pi-roam status and the server's log say what failed. Fix it, run pi-roam apply, then reload this page.",
      "Check smith-next status and the server log on the host. After fixing the problem, run smith-next apply and reload this page.",
    ],
  ])
  // This screen precedes the web plugin. Keep the host's signed-out shell,
  // but let a person select a complete command without surrounding prose.
  patch("dist/src/web/signed-out.js", [
    [
      '_jsx(EmptyState.Description, { children: messages("ownerLink") })',
      `_jsxs(EmptyState.Description, { children: [messages("ownerLink"),
      _jsxs("span", {className: "smith-login-method",children:["Installed",_jsx("code",{children:"smith-next login"})]}),
      _jsxs("span", {className: "smith-login-method",children:["From source",_jsx("code",{children:"pnpm next login"})]})
    ] })`,
    ],
  ])
  for (const file of ["link-page.ts", "relayed.ts"])
    patch(`plugins/sign-in/${file}`, [title])
  patch("plugins/sign-in/messages.ts", [
    ["Next time, open Pi at", "Next time, open Smith at"],
    ["Continue to Pi", "Continue to Smith"],
    ["access to this Pi.", "access to this Smith workspace."],
    ["sign you in to this Pi.", "sign you in to Smith."],
    ["this Pi has no host name", "Smith has no host name"],
    ["this Pi's own address", "Smith's own address"],
    ["Give the Pi a public address", "Give Smith a public address"],
    ["where Pi runs.", "where Smith runs."],
  ])
  // Keep functional @Pi mentions, package/plugin identifiers and runtime version
  // requirements unchanged. Never replace arbitrary user or transcript text.
  patch("plugins/coding/messages.ts", [
    ['chat: "Chat"', 'chat: "Conversation"'],
    ['\tmake: "Make"', '\tmake: "Create"'],
    ['"New thing…"', '"New document or tool…"'],
    ['"Hide things"', '"Hide documents and tools"'],
    ['"Show all things"', '"Show documents and tools"'],
  ])
  patch("plugins/transcript/messages.ts", [
    ['"Message Pi…"', '"Ask anything…"'],
    ["@Pi asks Pi", "@Pi asks the agent"],
    ["Mention @Pi to ask Pi.", "Mention @Pi to ask the agent."],
    ["messages go to Pi.", "messages go to the agent."],
    ['"Send to Pi"', '"Send to agent"'],
    ["Send to Pi in chat mode", "Send to the agent in chat mode"],
    ["Pi can't read this", "The agent can't read this"],
    ["Pi couldn't read this", "The agent couldn't read this"],
  ])
  patch("plugins/sessions/messages.ts", [
    ['defaultsTitle: "Agent defaults"', 'defaultsTitle: "New agents"'],
    [
      "New agents inherit these defaults. Existing agents keep their settings.",
      "New agents start with these. Agents you already have keep theirs.",
    ],
    [
      "Sign in with ChatGPT, Claude, Copilot or an API key to start an agent.",
      "Connect a model provider to start your first agent.",
    ],
    [
      "No model yet. An owner of this Pi signs in to a provider.",
      "No model yet. Ask the Smith owner to connect a provider.",
    ],
    ['signIn: "Sign in"', 'signIn: "Add a model provider"'],
  ])
  patch("plugins/providers/messages.ts", [
    ["Set in this Pi's ${file}", "Set in the server’s ${file}"],
  ])
  patch("plugins/commands/messages.ts", [
    [
      "Search commands, sessions, and documents…",
      "Search commands, agents, and documents…",
    ],
    ['"Search Pi"', '"Search Smith"'],
    ['"Search Pi…"', '"Search Smith…"'],
    ["From this Pi", "From this server"],
    ["This Pi's keybindings.json", "This server's keybindings.json"],
  ])
  patch("plugins/chrome/messages.ts", [
    ['"This Pi"', '"This server"'],
    ["This Pi's pi.json", "Server configuration (pi.json)"],
    ["this Pi loads its own copy", "Smith loads its own copy"],
    ["Shipped with Pi Roam", "Bundled with Smith"],
    ["The Pi's own copy", "The server's own copy"],
    ["all of this Pi's data", "all of this server's data"],
    ["then restart this Pi", "then restart Smith"],
  ])
}

// Reviewed English settings catalogs only. Bind substitutions to their full
// pinned source (including whitespace and keys); never transform the whole
// app, protocol names, service names, command output or interpolated values.
// Drop when the built-in catalogs can read a distribution display name.
const catalogs = {
  auth: "16c06da3c4dd8e540c941ff7f66640df3071c2a3661f933ffbfd304b43c35c75",
  backup: "bff2ff78933210df6be7ae8b080646ced522a357e54a43a2f1bd80840c11cca6",
  control: "12aa89519330426af346cafde64315d5b551ab18c9371ca0ec22bf5d96c048f3",
  files: "252f614ff8edda6b6a5208847b88d38882ef821e056bb3231f103a2eb0beede9",
  mcp: "a9f0b6970e7f31621e2edf027bfeb21f5fcb5986afeadfc3196c07b5f7700602",
  ports: "3e18bdd1eb57709af8349b282ac31b8c6f6a2c97ffe9fffda6c9e419a60784f7",
  prompt: "6f41d9ba20498b980459deb306c6540f002634b1c4714723a5a1ed6a6f2f9fb6",
  "public-address":
    "d754cdf54aa46d4c3fcd20bf5e6c8d1014d7c8d1f8d8468aa18a85e3f244f8f4",
  radius: "595d60915da6b2e53a1dfc0a58783808e23a184a775f3195fb1cd98a991e16bf",
  secrets: "1497ddc19c42ad68c724c07de4725aa13904e6fa9f58fe75961994a39642fb2c",
  ssh: "44eaf4b3e7e49437747d1e16135dde4f9d9aa6d73bc615e61ca38027054cf7c0",
  terminals: "ad9d8cbb54fc25817c034dd78e9e1d98c0a3d926a6b384bc95459c34d639798c",
  "things/page-messages.ts":
    "6ab885e07da92218cd5cd4a0ce343b4847810571407ce15dc7b7dccbd11ac116",
  vcs: "8ee534b0d213337b411854d985bf3924976e143787cdca3e3b635ce72a387961",
}
// A session is an agent to a person here. Its kind, ids, commands and tools keep
// their names. These catalogs are bound to their source like the ones above.
const vocabulary = {
  coding: "c35ee0e0908982684a17284b3dcb75239b401c33af51a9b4d25d07e80586d9ba",
  harness: "302c5996b9c87c1a156de2155c88d93abb60524657dad7131df2c7b64a0f370b",
  search: "7b680968d4f0e86830d83ae6f85a978801a2707213094d02d5694eb9c101d3e9",
  sessions: "03fef400d33cc1a22ee731a92f27d9526896e5919608a8125c35b4098095fcd8",
  transcript:
    "71309c046a778c781b42f45e73f6d2126167db0378d87d14047c8b94b1de946d",
}
const special = [
  [
    "You may not configure this session's agents.",
    "You may not change this agent.",
  ],
  [
    "Access applies to this session's main agent and subagents.",
    "Access applies to this agent and its subagents.",
  ],
  [
    "Pi makes this session Private to limit who can use the agents' new access.",
    "Smith makes this agent Private to limit who can use its new access.",
  ],
  ["This session's agent works on", "This agent works on"],
  ["session name unavailable", "name unavailable"],
  ["session's main conversation", "agent's main conversation"],
  [
    "Giving another session's agents a role elsewhere makes that session Private.",
    "Giving another agent a role elsewhere makes that agent Private.",
  ],
]
/** "session" to "agent" in the quoted texts of a line, never in its code. */
export function agentWords(line) {
  if (/^\s*(?:\/|\*)/.test(line)) return line
  return line.replace(/"[^"]*"|`[^`]*`/g, (text) => {
    for (const [from, to] of special) text = text.replaceAll(from, to)
    return text
      .replace(/\b([Aa]) session\b/g, "$1n agent")
      .replace(
        /\b([Ss])ession(s?)\b(?![^{}]*\})/g,
        (_, s, many) => (s === "S" ? "Agent" : "agent") + many
      )
  })
}
function vocabularies(root, patch) {
  for (const [name, expected] of Object.entries(vocabulary)) {
    const file = `plugins/${name}/messages.ts`
    const original = readFileSync(join(root, file), "utf8")
    if (createHash("sha256").update(original).digest("hex") !== expected)
      throw new Error(`Review the Smith agent words in ${file}`)
    const said = original.split("\n").map(agentWords).join("\n")
    if (said === original)
      throw new Error(`Missing Smith agent words in ${file}`)
    patch(file, [[original, said]])
  }
}
function settings(root, patch) {
  for (const [name, expected] of Object.entries(catalogs)) {
    const file = `plugins/${name.endsWith(".ts") ? name : `${name}/messages.ts`}`
    const original = readFileSync(join(root, file), "utf8")
    if (createHash("sha256").update(original).digest("hex") !== expected)
      throw new Error(`Review the Smith settings strings in ${file}`)
    const branded = original
      .split("\n")
      .map((line) => {
        if (/^\s*(?:\/|\*)/.test(line)) return line
        // Settings is one dialog here; name the page a person will look for.
        line = line.replaceAll(
          "Global → Radius connection",
          "Settings → Network → Radius"
        )
        line = line.replace('"Inherit things"', '"Inherit from above"')
        if (name.startsWith("things/"))
          line = agentWords(line).replace('make: "Make"', 'make: "Create"')
        if (!/\bPis?\b/.test(line)) return line
        return line
          .replaceAll("pi-roam server", "smith-next server")
          .replaceAll("pi-roam start", "smith-next start")
          .replace(
            "Pi Roam on Windows is in progress (ERNDL-1059)",
            "Windows support is in progress"
          )
          .replace(
            "There is no Pi's backup there.",
            "No Smith backup was found there."
          )
          .replace(
            "Home folder on this Pi's machine",
            "Home folder on the server"
          )
          .replace(
            "Pi on the session's machine",
            "The runtime on the session's machine"
          )
          .replace("Pi on the host", "Runtime on the host")
          .replace("Pi may not write", "Smith may not write")
          .replace(/\b([Tt])his Pi\b/g, "$1his server")
          .replace(/\b([Aa]) Pi\b/g, "$1 Smith server")
          .replace(/\b(your|Another|restored|old|No) Pi\b/g, "$1 server")
          .replace(/\bPis\b/g, "servers")
          .replace(/\bPi\b/g, "Smith")
      })
      .join("\n")
    if (branded === original)
      throw new Error(`Missing Smith settings strings in ${file}`)
    patch(file, [[original, branded]])
  }
}
