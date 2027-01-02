import { readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const parts = join(here, "projects/skylight/parts")

export const PROMPT =
  "Add a Tonight screen: the real sky above me, right now. Split the work, show me a few looks for the sky, and start the app when it’s ready."
export const LOOK_COMMENT = "Too faint. Make the lights glow!"
export const SYNC_NAME = "Fix the flaky sync test"

const tool = (name, args) => ({ name, args })
const bash = (command) => tool("bash", { command })
const read = (path) => tool("read", { path })

function filesOf(part) {
  const root = join(parts, part)
  return readdirSync(root, { recursive: true })
    .filter((path) => statSync(join(root, path)).isFile())
    .toSorted()
    .map((path) =>
      tool("write", { path, content: readFileSync(join(root, path), "utf8") })
    )
}

function builder({ key, part, name, goal, plan, test, commit, report }) {
  return {
    key,
    spawn: tool("spawn_subagent", {
      name,
      goal,
      profile: "builder",
      worktree: { branch: key },
    }),
    steps: [
      { say: plan, tools: [read("AGENTS.md"), read("index.html")] },
      { wait: 1400, tools: filesOf(part) },
      { wait: 1600, tools: [bash(test)] },
      { gate: key, tools: [bash(`git add -A && git commit -qm "${commit}"`)] },
      { say: report },
    ],
  }
}

const BUILDERS = [
  builder({
    key: "star-map",
    part: "stars",
    name: "Star map",
    goal: "Write src/stars.js for skylight: Orion, Cassiopeia and Ursa Major with their real shapes, and a function that places a star for a turn of the view. Add a test. Commit when the tests pass.",
    plan: "I write the three constellations as data, then the function that places them.",
    test: "node --test test/stars.test.js",
    commit: "Star map with three constellations",
    report:
      "The star map is ready in `src/stars.js`: three constellations, 19 stars. 3 tests pass.",
  }),
  builder({
    key: "night-sky",
    part: "sky",
    name: "Night sky",
    goal: "Write src/sky.js for skylight: a WebGL sky with stars, the Milky Way, northern lights and hills, with one set of values for each look. Commit when it draws.",
    plan: "One shader can draw all the looks. Each look is a small set of values.",
    test: "node --check src/sky.js",
    commit: "Night sky in one WebGL shader",
    report:
      "The sky is ready in `src/sky.js`: one shader, three looks, no images.",
  }),
  builder({
    key: "moon-planets",
    part: "moon",
    name: "Moon and planets",
    goal: "Write src/moon.js for skylight: the phase of the moon for a date, and when the planets rise. Add a test. Commit when the tests pass.",
    plan: "The phase follows from the days since a known new moon.",
    test: "node --test test/moon.test.js",
    commit: "Moon phase and planets",
    report:
      "The moon and the planets are ready in `src/moon.js`. 2 tests pass, one against a real full moon.",
  }),
]

const merge = ({ key }, text) =>
  bash(`git merge --no-ff ${key} -m "Merge ${key}: ${text}"`)

const PAGE = filesOf("join")

const MAIN = {
  key: "tonight",
  match: "Add a Tonight screen",
  title: "Tonight screen",
  tokens: 24_000,
  steps: [
    {
      wait: 700,
      say: "I read the app first.",
      tools: [
        read("AGENTS.md"),
        read("index.html"),
        read("src/app.js"),
        bash("git log --oneline -5"),
      ],
    },
    {
      wait: 900,
      say: "This splits into three parts that don’t touch each other. I start a subagent for each one, in its own worktree.",
      tools: BUILDERS.map((part) => part.spawn),
    },
    {
      wait: 900,
      say: "While they build, I draw three looks for you.",
      tools: [bash("npm run looks")],
    },
    {
      wait: 300,
      tools: ["aurora", "galaxy", "dusk"].map((look) =>
        read(`looks/${look}.png`)
      ),
    },
    {
      gate: "looks",
      tools: [
        tool("ask_user", {
          question: "Which sky do you want?",
          kind: "choice",
          options: [
            { label: "Northern lights", image: "looks/aurora.png" },
            { label: "Milky Way", image: "looks/galaxy.png" },
            { label: "Last light", image: "looks/dusk.png" },
          ],
        }),
      ],
    },
    {
      wait: 500,
      say: "Northern lights it is. I write the page around them.",
      tools: PAGE.filter(({ args }) => args.path !== "src/app.js"),
    },
    { gate: "join", wait: 0, say: "The page is ready for the three parts." },
    { wait: 500, tools: [merge(BUILDERS[0], "star map")] },
    { wait: 300, say: "The star map is merged." },
    { wait: 500, tools: [merge(BUILDERS[1], "night sky")] },
    { wait: 300, say: "The sky is merged. The moon is next." },
    {
      wait: 500,
      tools: [merge(BUILDERS[2], "moon and planets")],
    },
    {
      wait: 700,
      tools: PAGE.filter(({ args }) => args.path === "src/app.js"),
    },
    { wait: 700, tools: [bash("npm test")] },
    {
      wait: 600,
      tools: [tool("job_start", { command: "npm run dev", name: "skylight" })],
    },
    {
      wait: 500,
      say: "Your Tonight screen runs at http://localhost:4173\n\n- **The sky** has northern lights that move, and real constellations.\n- **Drag it** to look around.\n- **The moon and the planets** tell you when to go outside.",
    },
    {
      wait: 700,
      say: "More glow, coming up.",
      tools: [
        tool("edit", {
          path: "src/app.js",
          edits: [
            { oldText: "const GLOW = 0.26", newText: "const GLOW = 0.8" },
          ],
        }),
      ],
    },
    {
      wait: 500,
      tools: [
        bash('npm test && git add -A && git commit -qm "Tonight screen"'),
      ],
    },
    {
      wait: 400,
      say: "The lights are three times as bright now, and the page has them already. I committed the screen to `main`.",
    },
  ],
}

const SYNC = {
  key: "sync",
  match: "sync test fails",
  title: SYNC_NAME,
  tokens: 31_000,
  steps: [
    {
      say: "I run the test and read what it waits for.",
      tools: [read("test/sync.test.js"), bash("npm test")],
    },
    {
      gate: "sync",
      tools: [
        tool("ask_user", {
          question:
            "The test waits 50 ms for the sync, and a slow machine needs more. How do I fix it?",
          kind: "choice",
          options: [
            "Wait for the sync event (recommended)",
            "Raise the limit to 500 ms",
          ],
        }),
      ],
    },
    {
      wait: 1200,
      say: "The test now waits for the event itself.",
      tools: [
        tool("edit", {
          path: "test/sync.test.js",
          edits: [
            {
              oldText: "await wait(50)",
              newText: 'await once(store, "synced")',
            },
          ],
        }),
      ],
    },
    { wait: 2500, tools: [bash("npm test")] },
    { wait: 1500, say: "Fixed. The test waits for the `synced` event." },
  ],
}

const said = (key, title, match, tools, text, tokens) => ({
  key,
  title,
  match,
  tokens,
  steps: [{ tools }, { say: text }],
})

export const EARLIER = [
  {
    project: "tidewater",
    name: "Nightly dependency check",
    goal: "Check the dependencies for updates and known problems.",
    hoursAgo: 9,
    pinned: true,
  },
  {
    project: "tidewater",
    name: "Tide chart for January",
    goal: "Add the tide chart for January.",
    hoursAgo: 5,
  },
  {
    project: "skylight",
    name: "Ideas for version 0.5",
    goal: "Suggest three ideas for the next version.",
    hoursAgo: 3,
  },
  {
    project: "fieldnotes",
    name: "Release notes for 2.4",
    goal: "Write the release notes for 2.4.",
    hoursAgo: 1,
    unread: true,
  },
]

export const SYNC_AGENT = {
  project: "fieldnotes",
  name: SYNC_NAME,
  goal: "The sync test fails about once in ten runs. Find out why and fix it.",
}

export const AGENTS = [
  MAIN,
  ...BUILDERS.map(({ key, spawn, steps }) => ({
    key,
    title: spawn.args.name,
    match: spawn.args.goal.slice(0, 40),
    tokens: 14_000,
    steps,
  })),
  SYNC,
  said(
    "deps",
    EARLIER[0].name,
    EARLIER[0].goal,
    [read("package.json")],
    "Everything is up to date. No known problems.",
    12_000
  ),
  said(
    "tides",
    EARLIER[1].name,
    EARLIER[1].goal,
    [read("README.md")],
    "The chart for January is in. The highest tide is on January 4.",
    18_000
  ),
  said(
    "ideas",
    EARLIER[2].name,
    EARLIER[2].goal,
    [read("README.md"), read("index.html")],
    "1. A Tonight screen with the real sky.\n2. A note when the northern lights are strong.\n3. A red mode that keeps your eyes used to the dark.",
    16_000
  ),
  said(
    "notes",
    EARLIER[3].name,
    EARLIER[3].goal,
    [read("README.md")],
    "**Fieldnotes 2.4** finds your notes faster and syncs them on slow connections.",
    15_000
  ),
]
