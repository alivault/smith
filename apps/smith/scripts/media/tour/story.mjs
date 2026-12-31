import { LOOK_COMMENT, PROMPT, SYNC_NAME } from "./script.mjs"

const PROJECT = "skylight"

export async function prepare(page) {
  await page
    .getByRole("button", { name: "Select the project of the new agent" })
    .click()
  await page.getByRole("menuitem", { name: PROJECT }).first().click()
  await page
    .getByRole("heading", { name: `What’s next for ${PROJECT}?` })
    .waitFor()
}

function screen({ page }) {
  return {
    prompt: page.locator("textarea[name=prompt]:visible"),
    send: page.getByRole("button", { name: "Send", exact: true }),
    model: page.locator('button[aria-label^="Model:"]:visible'),
    panel: page.locator("[data-slot=popover-content]:visible").last(),
    dialog: page.getByRole("dialog").last(),
    effort: page.locator("[data-effort]:visible input[type=range]"),
    efforts: page.locator("[data-effort]:visible"),
    subagents: page.locator("[data-subagents-button]:visible").first(),
    inbox: page.locator("[data-inbox-button]:visible").first(),
    results: page.locator("[cmdk-item]:visible"),
    agent: (name) =>
      page
        .locator("[data-sidebar-agent-item]:visible", { hasText: name })
        .first(),
    toEnd: page.getByRole("button", { name: /^Jump to latest/ }).last(),
    tab: (id) => page.locator(`[data-tab-item="${id}"]:visible`).first(),
    body: (id) => page.locator(`[data-tab-body="${id}"]`),
    sidebar: page.getByRole("button", { name: "Toggle Sidebar" }).first(),
    addTab: page.getByRole("button", { name: "Add a tab" }).first(),
    chart: page.locator("[data-context-chart]").first(),
    text: (words) => page.getByText(words, { exact: true }).last(),
    button: (name) => page.getByRole("button", { name }).first(),
  }
}

async function lineOf(page, words) {
  await page
    .locator("diffs-container [data-line]", { hasText: words })
    .first()
    .waitFor()
  return page
    .locator("diffs-container [data-line]", { hasText: words })
    .first()
    .boundingBox()
}

async function ask(tour, { prompt, send, model, panel, effort, efforts }) {
  tour.chapter("Ask")
  await tour.wait(500)
  tour.look(1.36, 0.6, 1, 1300)
  await tour.click(prompt, { dx: 0.35 })
  await tour.wait(200)
  await tour.type(PROMPT, 17)
  await tour.wait(250)
  await tour.click(model)
  await tour.wait(650)
  await tour.still("models", panel)
  const thumb = await effort.boundingBox()
  const track = await efforts.boundingBox()
  const middle = thumb.y + thumb.height / 2
  await tour.drag(
    [thumb.x + thumb.width / 2, middle],
    [track.x + track.width - 14, middle],
    { ms: 550 }
  )
  await tour.wait(450)
  await tour.page.keyboard.press("Escape")
  await tour.wait(150)
  await tour.click(send)
  tour.look(1, 0.5, 0.5, 1100)
}

async function split(tour, { subagents }) {
  await tour.wait(700)
  tour.chapter("Subagents")
  await subagents.waitFor()
  await tour.wait(900)
  tour.look(1.32, 0.42, 1, 1100)
  await tour.click(subagents)
  await tour.wait(1700)
  tour.demo.open("sync")
  await tour.page.keyboard.press("Escape")
}

async function inbox(tour, { inbox: button, dialog, results, text, agent }) {
  tour.chapter("Inbox")
  tour.look(1.16, 0.4, 0.1, 1100)
  await tour.move(button)
  await tour.wait(900)
  await tour.click(button)
  await tour.wait(900)
  await tour.still("inbox", dialog)
  await tour.click(results.filter({ hasText: SYNC_NAME }).first(), { dx: 0.4 })
  await tour.wait(800)
  await tour.click(text("Wait for the sync event (recommended)"))
  await tour.wait(600)
  tour.look(1, 0.5, 0.5, 1000)
  await tour.click(agent("Tonight screen"))
}

async function choose(tour, { text, toEnd, button }) {
  tour.chapter("Questions")
  await tour.wait(900)
  tour.demo.open("looks")
  await text("Which sky do you want?").waitFor()
  await tour.wait(300)
  if (await toEnd.isVisible()) await tour.click(toEnd)
  await tour.wait(700)
  tour.look(1.2, 0.6, 0.7, 1000)
  await tour.move(button("View Last light"))
  await tour.wait(350)
  await tour.click(button("View Milky Way"))
  tour.look(1, 0.5, 0.5, 900)
  await tour.wait(1200)
  await tour.click(button("Previous image"))
  await tour.wait(1100)
  await tour.click(button("Choose"))
  await tour.wait(900)
}

async function merge(tour, { toEnd, tab }) {
  tour.chapter("Merge")
  for (const part of ["star-map", "night-sky", "moon-planets"]) {
    tour.demo.open(part)
    await tour.wait(450)
  }
  await tour.wait(900)
  tour.demo.open("join")
  await tour.wait(1300)
  if (await toEnd.isVisible()) await tour.click(toEnd)
  await tab("browser").waitFor({ timeout: 120_000 })
}

async function preview(tour, { body, toEnd }) {
  tour.chapter("Browser")
  await tour.wait(1000)
  if (await toEnd.isVisible()) await tour.click(toEnd)
  await tour.wait(200)
  const sky = await body("browser").boundingBox()
  const at = (dx, dy) => [sky.x + sky.width * dx, sky.y + sky.height * dy]
  await tour.drag(at(0.75, 0.52), at(0.22, 0.56), { ms: 1300, shape: "grab" })
  await tour.wait(500)
}

async function splits(tour, { tab, body, sidebar }) {
  tour.chapter("Splits")
  await tour.click(sidebar)
  await tour.wait(550)
  await tour.click(tab("plugin:git:changes"))
  await tour.wait(700)
  const pane = await body("plugin:git:changes").boundingBox()
  await tour.drag(
    tab("browser"),
    [pane.x + pane.width - 70, pane.y + pane.height * 0.45],
    { ms: 950, hold: 380 }
  )
  await tour.wait(700)
  const conversation = await body("conversation").boundingBox()
  const edge = conversation.x + conversation.width
  const height = conversation.y + conversation.height * 0.5
  await tour.drag([edge, height], [edge - 290, height + 20], { ms: 800 })
  const changes = await body("plugin:git:changes").boundingBox()
  const right = changes.x + changes.width
  await tour.drag([right, height], [right - 130, height - 10], { ms: 600 })
  await tour.wait(200)
}

async function comment(tour, { page, body, button, send, prompt }) {
  tour.chapter("Comments")
  tour.look(1.3, 0.62, 0.45, 1100)
  await tour.click(button(/src\/app\.js/))
  await tour.wait(900)
  const line = await lineOf(page, "const GLOW")
  await tour.move([line.x + 60, line.y + line.height / 2])
  await tour.wait(300)
  await tour.click([line.x + 1, line.y + line.height / 2])
  await tour.wait(400)
  await tour.type(LOOK_COMMENT, 30)
  await tour.wait(300)
  await tour.click(button("Add to prompt"))
  await tour.wait(500)
  await tour.still("comment", body("plugin:git:changes"), body("browser"))
  tour.look(1, 0.5, 0.5, 1000)
  await prompt.waitFor()
  await tour.click(send)
  await tour.wait(3900)
}

async function history(tour, { tab, body, reveal }) {
  tour.chapter("History")
  await reveal(tab("plugin:git:history"))
  await tour.click(tab("plugin:git:history"))
  tour.look(1.3, 0.62, 0.1, 1100)
  await tour.wait(900)
  const rows = body("plugin:git:history")
  await tour.move(rows.getByText(/^Merge night-sky/).first())
  await tour.wait(700)
  tour.mark("workspace")
  await tour.still("history", rows)
  await tour.click(rows.getByText(/^Night sky in one/).first())
  await tour.wait(1700)
}

async function images(tour, { page, tab, body, reveal }) {
  tour.chapter("Images")
  await reveal(tab("plugin:images"))
  await tour.click(tab("plugin:images"))
  await tour.wait(1000)
  await tour.still("images", body("plugin:images"))
  tour.look(1, 0.5, 0.5, 900)
  await tour.click(
    body("plugin:images")
      .getByRole("button", { name: /^Open / })
      .last()
  )
  await tour.wait(1300)
  await page.keyboard.press("ArrowLeft")
  await tour.wait(1000)
  await page.keyboard.press("Escape")
  await tour.wait(400)
}

async function context(tour, { page, addTab, chart, body }) {
  tour.chapter("Context")
  await tour.click(addTab)
  await tour.wait(500)
  await tour.click(page.getByRole("menuitem", { name: "Context" }))
  tour.look(1.36, 0.6, 0.2, 1100)
  await chart.waitFor()
  await tour.wait(900)
  await tour.move(chart, { dx: 0.25, dy: 0.7 })
  await tour.move(chart, { dx: 0.93, dy: 0.6, ms: 1300 })
  await tour.still("context", body("plugin:context"))
  const bar = body("plugin:context").locator("[data-context-bar]")
  await tour.move(bar, { dx: 0.06 })
  await tour.move(bar, { dx: 0.34, ms: 900 })
  await tour.wait(400)
}

async function finish(tour, { button, page, sidebar }) {
  tour.chapter("Done")
  tour.look(1, 0.5, 0.5, 1100)
  const maximize = page.getByRole("button", { name: "Maximize pane" }).last()
  await tour.click(maximize)
  await tour.wait(900)
  tour.mark("app")
  const { width, height } = page.viewportSize()
  await tour.drag([width * 0.72, height * 0.6], [width * 0.4, height * 0.57], {
    ms: 1900,
    shape: "grab",
  })
  await tour.wait(1300)
  tour.agent = new URL(page.url()).searchParams.get("agent")
  await tour.click(sidebar)
  await tour.wait(400)
  await tour.click(button("New agent"))
  await tour.wait(1200)
}

const SCENES = [
  ask,
  split,
  inbox,
  choose,
  merge,
  preview,
  splits,
  comment,
  history,
  images,
  context,
  finish,
]

export async function tell(tour, afterScene) {
  const parts = {
    page: tour.page,
    ...screen(tour),
    async reveal(target) {
      await target.evaluate((element) => window.tourReveal(element))
      await tour.wait(480)
    },
  }
  for (const scene of SCENES) {
    await scene(tour, parts)
    await afterScene?.(scene.name)
  }
}
