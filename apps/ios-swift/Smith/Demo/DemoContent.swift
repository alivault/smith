import Foundation

nonisolated enum DemoContent {
  static let home = "/Users/demo"
  static let code = home + "/code"
  static let storefront = code + "/storefront"
  static let ledger = code + "/ledger-api"
  static let ios = code + "/field-notes-ios"
  static let projects = [storefront, ledger, ios]

  struct Agent {
    var id: String
    var project: String
    var title: String
    var minutesAgo: Double
    var unread = false
    var items: [[String: Any]]
    var streaming = false
    var needsInput = false
    var workingMessage: String?
    var todo: [[String: Any]] = []
    var contextPercent: Double = 18
    var parent: String?
  }

  static func agents(now: Date) -> [Agent] {
    let t = { (minutes: Double) in (now.timeIntervalSince1970 - minutes * 60) * 1000 }
    return [
      Agent(
        id: "d1", project: storefront, title: "Add dark mode to the settings page", minutesAgo: 6,
        items: darkModeConversation(t),
        todo: [
          todo("1", "Find where the theme is set", .done),
          todo("2", "Add a theme toggle to Settings", .done),
          todo("3", "Save the choice and follow the system", .done),
          todo("4", "Check contrast in both themes", .done),
        ], contextPercent: 31),
      Agent(
        id: "d2", project: storefront, title: "Fix the flaky checkout test", minutesAgo: 1,
        items: flakyTestConversation(t), streaming: true, workingMessage: "Working…",
        todo: [
          todo("1", "Run the checkout test 50 times", .active),
          todo("2", "Find the race in the cart total", .pending),
          todo("3", "Fix it and run the suite again", .pending),
        ], contextPercent: 12),
      Agent(
        id: "d3", project: storefront, title: "Store order history", minutesAgo: 3,
        items: databaseConversation(t), streaming: true, needsInput: true,
        workingMessage: "Waiting for your answer…", contextPercent: 9),
      Agent(
        id: "d8", project: storefront, title: "New product page", minutesAgo: 4,
        items: productPageConversation(t), streaming: true, needsInput: true,
        workingMessage: "Waiting for your answer…", contextPercent: 11),
      Agent(
        id: "d4", project: ledger, title: "Add rate limiting to the public API", minutesAgo: 42, unread: true,
        items: rateLimitConversation(t), contextPercent: 44),
      Agent(
        id: "d5", project: ledger, title: "Write the v2 migration guide", minutesAgo: 60 * 5,
        items: simpleConversation(
          t(60 * 5), "Write a migration guide from the v1 to the v2 API for our customers.",
          migrationReply), contextPercent: 27),
      Agent(
        id: "d6", project: ios, title: "Speed up launch on older iPhones", minutesAgo: 60 * 26,
        items: simpleConversation(
          t(60 * 26), "Launch takes 3 seconds on an iPhone 12. Find out why and suggest fixes.", launchReply),
        contextPercent: 52),
      Agent(
        id: "d7", project: storefront, title: "Find the race in the cart total", minutesAgo: 1,
        items: simpleConversation(
          t(1), "Find out why the cart total is sometimes 0 in the checkout test.",
          "The test reads the total before the price request ends."), contextPercent: 6, parent: "d2"),
    ]
  }

  enum TodoStatus: String { case pending, active, done }

  static func todo(_ id: String, _ text: String, _ status: TodoStatus) -> [String: Any] {
    ["id": id, "text": text, "status": status.rawValue]
  }

  nonisolated(unsafe) static let model: [String: Any] = [
    "id": "claude-opus-4-5", "provider": "anthropic", "name": "Claude Opus 4.5", "reasoning": true,
  ]
  nonisolated(unsafe) static let models: [[String: Any]] = [
    model,
    ["id": "claude-sonnet-4-5", "provider": "anthropic", "name": "Claude Sonnet 4.5", "reasoning": true],
    ["id": "claude-opus-4-20250514", "provider": "anthropic", "name": "Claude Opus 4", "reasoning": true],
    ["id": "claude-opus-4-20250620", "provider": "anthropic", "name": "Claude Opus 4", "reasoning": true],
    ["id": "claude-opus-4-6", "provider": "anthropic", "name": "Claude Opus 4.6", "reasoning": true],
    ["id": "gpt-5", "provider": "openai", "name": "GPT-5", "reasoning": true],
    ["id": "gpt-5-codex", "provider": "openai-codex", "name": "GPT-5", "reasoning": true],
    ["id": "gpt-5.2-codex", "provider": "openai-codex", "name": "GPT-5.2", "reasoning": true],
  ]
  static let thinkingLevels = ["off", "minimal", "low", "medium", "high"]

  static func user(_ key: Int, _ text: String) -> [String: Any] {
    ["kind": "user", "itemKey": "entry:\(key)", "forkEntryId": "\(key)", "text": text, "images": [Any]()]
  }

  static func assistant(_ key: Int, _ blocks: [[String: Any]], start: Double, end: Double?) -> [String: Any] {
    var item: [String: Any] = [
      "kind": "assistant", "itemKey": "entry:\(key)", "branchEntryId": "\(key)", "blocks": blocks,
      "streaming": end == nil, "done": end != nil,
      "model": ["id": model["id"]!, "provider": model["provider"]!], "startedAt": start,
    ]
    if let end { item["endedAt"] = end }
    return item
  }

  static func text(_ key: Int, _ text: String) -> [String: Any] {
    ["type": "text", "blockKey": "entry:\(key):part:0:text", "text": text]
  }

  static func tool(
    _ key: Int, _ call: String, _ name: String, _ args: [String: Any], output: String, details: [String: Any]? = nil,
    running: Bool = false, start: Double
  ) -> [String: Any] {
    var block: [String: Any] = [
      "type": "tool", "blockKey": "entry:\(key):tool:\(call)", "callId": call, "name": name, "args": args,
      "output": output, "isError": false, "running": running, "startedAt": start,
    ]
    if !running { block["endedAt"] = start + 900 }
    if let details { block["details"] = details }
    return block
  }

  static func simpleConversation(_ at: Double, _ prompt: String, _ reply: String) -> [[String: Any]] {
    [user(1, prompt), assistant(2, [text(2, reply)], start: at - 40_000, end: at)]
  }

  static func darkModeConversation(_ t: (Double) -> Double) -> [[String: Any]] {
    let s = t(9)
    return [
      user(1, "Add a dark mode to the settings page. It should follow the system by default."),
      assistant(
        2,
        [
          tool(
            2, "c0", "todo",
            ["op": "set", "items": darkModePlan.map { ["text": $0.text] }],
            output: "Plan: 0 of 4 done.",
            details: [
              "items": darkModePlan.enumerated().map { index, item in
                ["id": "\(index + 1)", "text": item.text, "status": item.status]
              }
            ],
            start: s - 1000),
          tool(
            2, "c1", "bash", ["command": "rg -n \"theme\" src --type tsx | head"],
            output:
              "src/app/settings/page.tsx:4:import { useTheme } from \"@/lib/theme\"\nsrc/lib/theme.ts:1:export type Theme = \"light\" | \"system\"\n",
            start: s),
          tool(
            2, "c2", "read", ["path": "src/lib/theme.ts"], output: fileText(storefront, "src/lib/theme.ts", base: true),
            start: s + 2000),
        ], start: s, end: s + 4000),
      assistant(
        3,
        [
          tool(
            3, "c3", "edit", ["path": "src/lib/theme.ts"], output: "Edited src/lib/theme.ts",
            details: ["patch": DemoDiff.patch(path: "src/lib/theme.ts", old: themeOld, new: themeNew)],
            start: s + 6000),
          tool(
            3, "c4", "write", ["path": "src/components/ThemeToggle.tsx", "content": themeToggle],
            output: "Wrote src/components/ThemeToggle.tsx", start: s + 9000),
          tool(
            3, "c5", "edit", ["path": "src/app/settings/page.tsx"], output: "Edited src/app/settings/page.tsx",
            details: ["patch": DemoDiff.patch(path: "src/app/settings/page.tsx", old: settingsOld, new: settingsNew)],
            start: s + 12000),
          tool(
            3, "c6", "bash", ["command": "pnpm test settings"],
            output:
              " ✓ settings/page.test.tsx (4 tests) 212ms\n ✓ lib/theme.test.ts (3 tests) 18ms\n\n Test Files  2 passed (2)\n      Tests  7 passed (7)\n",
            start: s + 15000),
        ], start: s + 6000, end: s + 19000),
      assistant(4, [text(4, darkModeReply)], start: s + 20000, end: t(6)),
    ]
  }

  static let darkModePlan: [(text: String, status: String)] = [
    ("Find where the theme is set", "active"),
    ("Add dark to the theme type", "pending"),
    ("Add the toggle to Settings", "pending"),
    ("Run the settings tests", "pending"),
  ]

  static let darkModeReply = """
    Dark mode is in. Settings now has an **Appearance** row with three choices, and the default \
    follows the system.

    ## What changed

    - `src/lib/theme.ts` adds `"dark"` to the theme type and reads the system setting.
    - `src/components/ThemeToggle.tsx` is a new segmented control.
    - `src/app/settings/page.tsx` shows the toggle under **Display**.

    ```tsx
    <ThemeToggle value={theme} onChange={setTheme} />
    ```

    The choice is saved in `localStorage`, so it stays after a reload. All 7 tests pass.

    ```mermaid
    flowchart LR
      Saved{Saved choice?} -->|yes| Use[Use it]
      Saved -->|no| System[Follow the system]
    ```

    | Theme | Text contrast |
    | --- | --- |
    | Light | 12.6 : 1 |
    | Dark | 13.1 : 1 |
    """

  static func flakyTestConversation(_ t: (Double) -> Double) -> [[String: Any]] {
    let s = t(14)
    return [
      user(1, "The checkout test fails about one run in ten on CI. Find out why."),
      assistant(
        2,
        [
          tool(
            2, "c1", "bash", ["command": "pnpm vitest run tests/checkout.test.ts --repeat 50"],
            output:
              " × checkout.test.ts > applies a coupon (run 7)\n   → expected 45 to be 40.5\n\n Tests  6 failed | 94 passed (100)\n",
            start: s),
          tool(2, "c2", "read", ["path": "src/checkout/cart.ts"], output: cart, start: s + 3000),
        ], start: s, end: s + 5000),
      assistant(3, [text(3, flakyFinding)], start: s + 6000, end: t(10)),
      user(4, "Good find. Fix it and run the test 50 times."),
      assistant(
        5,
        [
          tool(
            5, "c3", "edit", ["path": "src/checkout/coupon.ts"], output: "Edited src/checkout/coupon.ts",
            details: ["patch": DemoDiff.patch(path: "src/checkout/coupon.ts", old: couponOld, new: couponNew)],
            start: t(1.5))
        ], start: t(1.5), end: t(1.2)),
      assistant(6, [text(6, "")], start: t(1), end: nil),
    ]
  }

  static let flakyFinding = """
    Found it. `applyCoupon` reads the cart total **before** the prices finish loading. When \
    the price request is slow, the discount applies to a stale total.

    ```ts
    // src/checkout/coupon.ts
    export async function applyCoupon(cart: Cart, code: string) {
      const total = cart.total          // can be stale here
      cart.discount = total * rate(code)
    }
    ```

    It fails only when the price request takes longer than the coupon lookup, which is why \
    it happens about one run in ten.
    """

  static let couponOld = """
    export async function applyCoupon(cart: Cart, code: string) {
      const total = cart.total
      cart.discount = total * rate(code)
    }
    """

  static let couponNew = """
    export async function applyCoupon(cart: Cart, code: string) {
      const total = await cart.loadedTotal()
      cart.discount = total * rate(code)
    }
    """

  static let flakyReply = """
    I changed `applyCoupon` to wait for `cart.loadedTotal()`, so the discount always uses the \
    final prices. The fix is one line, and the coupon code no longer reads the cart while it \
    loads.

    Next, I am running the checkout test 50 times in a row to make sure the race is gone:

    ```sh
    pnpm vitest run tests/checkout.test.ts --repeat 50
    ```

    So far, every run passes. When all 50 are done, I will run the whole suite once and \
    commit the fix with a short note about the cause.

    All 50 runs passed, and the full suite is green. The fix is ready for review in the \
    Changes tab.
    """
  static let flakyShown = 30

  static func databaseConversation(_ t: (Double) -> Double) -> [[String: Any]] {
    let s = t(3)
    return [
      user(1, "We need to keep order history for a year. Set up the storage for it."),
      assistant(
        2,
        [
          text(2, "Before I start, I need one decision from you."),
          tool(
            2, "ask1", "ask_user",
            [
              "question": "Which **database** should store the order history?", "kind": "choice",
              "options": [
                ["label": "Postgres", "description": "The database the API already uses"],
                ["label": "SQLite", "description": "One file, no server"],
                ["label": "DynamoDB", "description": "Managed, pay per request"],
              ], "allow_other": true,
            ], output: "", details: ["questionId": "ask1", "status": "waiting"], running: true, start: s),
        ], start: s, end: s + 1500),
    ]
  }

  static func productPageConversation(_ t: (Double) -> Double) -> [[String: Any]] {
    let s = t(4)
    let options = [("Large photo", "The product fills the screen"), ("Details first", "Price and sizes at the top")]
    let files = Dictionary(
      uniqueKeysWithValues: options.indices.map { index in
        ("mockups/\(index + 1).png",
          ["path": "mockups/\(index + 1).png", "url": "/api/files/raw?path=mockups/\(index + 1).png", "width": 600, "height": 1000]
            as [String: Any])
      })
    return [
      user(1, "Design a new product page for the phone. Show me two versions first."),
      assistant(
        2,
        [
          tool(
            2, "ask2", "ask_user",
            [
              "question": "Which **product page** do you like more?", "kind": "choice",
              "options": options.enumerated().map { index, option in
                ["label": option.0, "description": option.1, "image": "mockups/\(index + 1).png"]
              },
            ], output: "", details: ["questionId": "ask2", "status": "waiting", "imageFiles": files], running: true,
            start: s)
        ], start: s, end: s + 1500),
    ]
  }

  static func rateLimitConversation(_ t: (Double) -> Double) -> [[String: Any]] {
    let s = t(50)
    return [
      user(1, "Add rate limiting to the public API: 100 requests a minute for each API key."),
      assistant(
        2,
        [
          tool(
            2, "c1", "read", ["path": "src/middleware/index.ts"],
            output: "export { auth } from \"./auth\"\nexport { logging } from \"./logging\"\n", start: s),
          tool(
            2, "c2", "bash", ["command": "go test ./internal/ratelimit/..."],
            output: "ok  \tledger/internal/ratelimit\t0.412s\n", start: s + 3000),
        ], start: s, end: s + 5000),
      assistant(3, [text(3, rateLimitReply)], start: s + 6000, end: t(42)),
    ]
  }

  static let rateLimitReply = """
    Rate limiting is on for every route under `/v1`. Each API key gets **100 requests a minute**, \
    with a token bucket in Redis, so the limit holds across all API servers.

    ```go
    limiter := ratelimit.New(redis, ratelimit.PerMinute(100))
    router.Use(limiter.ByHeader("X-API-Key"))
    ```

    A client over the limit gets `429 Too Many Requests` with a `Retry-After` header. I added \
    tests for the limit, the reset, and two servers that share one bucket.
    """

  static let migrationReply = """
    Here is a first draft of **Migrating to API v2**.

    ## Breaking changes

    1. Amounts are in cents (`1250`), not decimal strings (`"12.50"`).
    2. `GET /v1/invoices` becomes `GET /v2/invoices` with cursor pages.
    3. Errors have one shape: `{ "error": { "code", "message" } }`.

    ## Steps

    - Update the SDK to 2.0.
    - Change amount fields to integers.
    - Replace `page` with the `cursor` that each answer returns.

    v1 keeps working until **June 30**. Do you want examples in Python and Node too?
    """

  static let launchReply = """
    I profiled a cold launch with Instruments. Most of the 3 seconds go to three things:

    | Step | Time |
    | --- | --- |
    | Decoding all notes at start | 1.4 s |
    | Loading fonts for the editor | 0.6 s |
    | Building the map view | 0.5 s |

    ## Suggested fixes

    - Load the note list first and decode the rest in the background.
    - Register the custom fonts lazily, when the editor opens.
    - Show the map only when its tab opens.

    Together, these should bring launch under **1 second** on an iPhone 12.
    """

  static let reply = """
    Sure. Here is how I would do it:

    1. Read the code around the change and keep it small.
    2. Add a test that fails before the fix.
    3. Run the tests, then tell you what changed.

    I will keep the change in one commit, so it is easy to review in the Changes tab, and I \
    will tell you if anything looks risky along the way.

    This is the **demo**, so nothing runs. Connected to your own Smith server, the agent \
    edits files and runs commands on your computer while you watch here.
    """

  static func answerReply(_ choice: String) -> String {
    """
    Thanks. I'll use **\(choice)** for the order history. The plan:

    - A `orders_history` table with the order, the customer, and the total.
    - A nightly job that removes rows older than a year.
    - An index on the customer and the date, for the account page.

    (In the demo, nothing runs. With your own Smith server, I would start now.)
    """
  }

  struct Project {
    var files: [String: String]
    var base: [String: String?]
    var commits: [Commit]
    var branch = "main"
    var staged: Set<String> = []
    var ahead = 0
    var behind = 0
    var branches = ["main"]
    var remoteBranches = ["origin/main"]
  }

  struct Commit {
    var hash: String
    var author: String
    var email: String
    var daysAgo: Double
    var subject: String
    var body: String = ""
    var files: [(String, String, String)]
  }

  static let images: Set<String> = ["public/hero.png"]

  static func project(_ path: String) -> Project {
    switch path {
    case storefront:
      return Project(
        files: [
          "README.md": storefrontReadme,
          "docs/architecture.md": architecture,
          "public/hero.png": "",
          "package.json": packageJSON,
          "src/app/settings/page.tsx": settingsNew,
          "src/components/ThemeToggle.tsx": themeToggle,
          "src/lib/theme.ts": themeNew,
          "src/checkout/cart.ts": cart,
          "tests/checkout.test.ts": checkoutTest,
        ],
        base: [
          "src/app/settings/page.tsx": settingsOld, "src/components/ThemeToggle.tsx": nil, "src/lib/theme.ts": themeOld,
        ],
        commits: [
          Commit(
            hash: "8f2c1d94b7e0a3f6c5d2e1b0a9f8e7d6c5b4a392", author: "Maya Chen", email: "maya@example.com",
            daysAgo: 0.2, subject: "Show the order total with tax on the cart page",
            body: "The total now includes tax for the shipping country.",
            files: [("src/checkout/cart.ts", cartOld, cart)]),
          Commit(
            hash: "4a7e9b2c1d0f8e7a6b5c4d3e2f1a0b9c8d7e6f51", author: "Sam Ortiz", email: "sam@example.com",
            daysAgo: 1.4, subject: "Add a test for coupons in the checkout",
            files: [("tests/checkout.test.ts", "", checkoutTest)]),
          Commit(
            hash: "c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4", author: "Maya Chen", email: "maya@example.com",
            daysAgo: 3, subject: "Write the architecture notes",
            files: [("docs/architecture.md", "", architecture)]),
          Commit(
            hash: "1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c", author: "Sam Ortiz", email: "sam@example.com",
            daysAgo: 9, subject: "Start the storefront", files: [("README.md", "", storefrontReadme)]),
        ],
        ahead: 1, branches: ["main", "feature/coupons"],
        remoteBranches: ["origin/main", "origin/feature/coupons", "origin/fix/tax-rounding"])
    case ledger:
      return Project(
        files: [
          "README.md": "# ledger-api\n\nThe billing API: invoices, payments, and usage.\n\n```sh\ngo run ./cmd/api\n```\n",
          "cmd/api/main.go": "package main\n\nfunc main() {\n\tserver.Run()\n}\n",
          "internal/ratelimit/limiter.go":
            "package ratelimit\n\n// New returns a token bucket limiter backed by Redis.\nfunc New(r Redis, rate Rate) *Limiter {\n\treturn &Limiter{redis: r, rate: rate}\n}\n",
          "docs/migration-v2.md": "# Migrating to API v2\n\nAmounts are in cents. See the steps below.\n",
        ], base: [:],
        commits: [
          Commit(
            hash: "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d", author: "Priya Nair", email: "priya@example.com",
            daysAgo: 0.03, subject: "Limit each API key to 100 requests a minute",
            files: [("internal/ratelimit/limiter.go", "", "package ratelimit\n")]),
          Commit(
            hash: "2f3e4d5c6b7a8f9e0d1c2b3a4f5e6d7c8b9a0f1e", author: "Priya Nair", email: "priya@example.com",
            daysAgo: 6, subject: "Return amounts in cents in v2", files: [("cmd/api/main.go", "", "package main\n")]),
        ])
    default:
      return Project(
        files: [
          "README.md": "# Field Notes\n\nAn iPhone app to take notes on a map.\n",
          "FieldNotes/App.swift":
            "import SwiftUI\n\n@main\nstruct FieldNotesApp: App {\n  var body: some Scene {\n    WindowGroup { NoteList() }\n  }\n}\n",
          "FieldNotes/NoteList.swift": "import SwiftUI\n\nstruct NoteList: View {\n  var body: some View { Text(\"Notes\") }\n}\n",
        ], base: [:],
        commits: [
          Commit(
            hash: "7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b", author: "Leo Park", email: "leo@example.com",
            daysAgo: 2, subject: "Add the map tab", files: [("FieldNotes/App.swift", "", "import SwiftUI\n")]),
        ])
    }
  }

  static func fileText(_ project: String, _ path: String, base: Bool = false) -> String {
    let data = Self.project(project)
    if base, let old = data.base[path] { return old ?? "" }
    return data.files[path] ?? ""
  }

  static let storefrontReadme = """
    # Storefront

    The web shop for **Acme Outdoor**: product pages, the cart, and checkout.

    ## Run it

    ```sh
    pnpm install
    pnpm dev
    ```

    Open http://localhost:3000.

    ## Layout

    - `src/app` holds the pages.
    - `src/checkout` holds the cart and the payment flow.
    - `tests` holds the end-to-end tests.

    ## Themes

    The shop has a light and a dark theme. By default it follows the system.
    """

  static let architecture = """
    # Architecture

    The storefront is a Next.js app. It reads products from the **ledger API** and keeps the cart \
    in a cookie.

    ## Checkout

    1. The cart page asks the API for prices and tax.
    2. Payment goes to the payment provider in an iframe.
    3. The API confirms the order and sends the receipt.

    > Prices always come from the API, never from the page.
    """

  static let packageJSON = """
    {
      "name": "storefront",
      "private": true,
      "scripts": {
        "dev": "next dev",
        "build": "next build",
        "test": "vitest run"
      }
    }
    """

  static let themeOld = """
    export type Theme = "light" | "system"

    export function resolveTheme(theme: Theme): "light" {
      return "light"
    }
    """

  static let themeNew = """
    export type Theme = "light" | "dark" | "system"

    export function resolveTheme(theme: Theme): "light" | "dark" {
      if (theme !== "system") return theme
      return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
    }

    export function saveTheme(theme: Theme) {
      localStorage.setItem("theme", theme)
    }
    """

  static let themeToggle = """
    import { Theme } from "@/lib/theme"

    export function ThemeToggle(props: { value: Theme; onChange: (theme: Theme) => void }) {
      return (
        <SegmentedControl
          label="Appearance"
          value={props.value}
          options={["light", "dark", "system"]}
          onChange={props.onChange}
        />
      )
    }
    """

  static let settingsOld = """
    import { useTheme } from "@/lib/theme"

    export default function SettingsPage() {
      return (
        <Page title="Settings">
          <Section title="Account">
            <EmailRow />
            <PasswordRow />
          </Section>
        </Page>
      )
    }
    """

  static let settingsNew = """
    import { useTheme, saveTheme } from "@/lib/theme"
    import { ThemeToggle } from "@/components/ThemeToggle"

    export default function SettingsPage() {
      const [theme, setTheme] = useTheme()
      return (
        <Page title="Settings">
          <Section title="Account">
            <EmailRow />
            <PasswordRow />
          </Section>
          <Section title="Display">
            <ThemeToggle value={theme} onChange={(next) => { setTheme(next); saveTheme(next) }} />
          </Section>
        </Page>
      )
    }
    """

  static let cartOld = """
    export function total(items: Item[]) {
      return items.reduce((sum, item) => sum + item.price * item.quantity, 0)
    }
    """

  static let cart = """
    export function total(items: Item[], taxRate: number) {
      const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0)
      return Math.round(subtotal * (1 + taxRate))
    }
    """

  static let checkoutTest = """
    import { total } from "../src/checkout/cart"

    test("adds an item", () => {
      expect(total([{ price: 20, quantity: 2 }], 0)).toBe(40)
    })

    test("applies a coupon", async () => {
      const cart = await openCart({ coupon: "SPRING10" })
      expect(cart.total).toBe(40.5)
    })
    """
}

nonisolated enum DemoDiff {
  static func patch(path: String, old: String, new: String) -> String {
    let a = old.isEmpty ? [] : old.components(separatedBy: "\n")
    let b = new.isEmpty ? [] : new.components(separatedBy: "\n")
    let difference = b.difference(from: a)
    var removed = Set<Int>()
    var inserted = Set<Int>()
    for change in difference {
      switch change {
      case .remove(let offset, _, _): removed.insert(offset)
      case .insert(let offset, _, _): inserted.insert(offset)
      }
    }
    var lines: [String] = []
    var i = 0
    var j = 0
    while i < a.count || j < b.count {
      if i < a.count, removed.contains(i) {
        lines.append("-" + a[i])
        i += 1
      } else if j < b.count, inserted.contains(j) {
        lines.append("+" + b[j])
        j += 1
      } else {
        if i < a.count { lines.append(" " + a[i]) }
        i += 1
        j += 1
      }
    }
    let header =
      old.isEmpty
      ? "diff --git a/\(path) b/\(path)\nnew file mode 100644\n--- /dev/null\n+++ b/\(path)\n"
      : "diff --git a/\(path) b/\(path)\n--- a/\(path)\n+++ b/\(path)\n"
    let range = "@@ -\(a.isEmpty ? 0 : 1),\(a.count) +\(b.isEmpty ? 0 : 1),\(b.count) @@\n"
    return header + range + lines.joined(separator: "\n") + "\n"
  }
}
