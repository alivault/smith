import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const SKY = join(here, "projects/skylight/parts/sky/src/sky.js")

export async function renderLooks(browser, dir) {
  mkdirSync(dir, { recursive: true })
  const page = await browser.newPage({
    viewport: { width: 640, height: 400 },
    deviceScaleFactor: 2,
  })
  const source = readFileSync(SKY, "utf8")
  const module = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
  await page.setContent(
    `<style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style>`
  )
  for (const look of ["aurora", "galaxy", "dusk"]) {
    await page.evaluate(
      async ({ module, look }) => {
        const { LOOKS, createSky } = await import(module)
        const canvas = document.createElement("canvas")
        document.body.replaceChildren(canvas)
        createSky(canvas, LOOKS[look])({ time: 40, turn: 0 })
      },
      { module, look }
    )
    writeFileSync(join(dir, `${look}.png`), await page.screenshot())
  }
  await page.close()
}
