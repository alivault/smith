import { afterEach, beforeEach, expect, test } from "vite-plus/test"

import { overviewComposer } from "@/lib/smith/overview-composer"

const LAUNCH = { machineId: "local", project: "/code/app", title: "Fix it" }

let hideOverview: () => void
beforeEach(() => {
  hideOverview = overviewComposer.showOverview()
})
afterEach(() => hideOverview())

test("the card opens at the aimed corner once, then in the middle", () => {
  overviewComposer.aim({ x: 10, y: 20 })
  overviewComposer.open("/code/app")
  expect(overviewComposer.state().corner).toEqual({ x: 10, y: 20 })
  overviewComposer.close()
  overviewComposer.open("/code/app")
  expect(overviewComposer.state().corner).toBeUndefined()
})

test("an open card keeps its place when its project changes", () => {
  overviewComposer.aim({ x: 10, y: 20 })
  overviewComposer.open("/code/app")
  overviewComposer.open("/code/site")
  expect(overviewComposer.state()).toMatchObject({
    isOpen: true,
    corner: { x: 10, y: 20 },
    project: "/code/site",
  })
})

test("a prompt that the server refused opens its card again", () => {
  overviewComposer.open("/code/app")
  overviewComposer.launch(LAUNCH)
  expect(overviewComposer.state().isOpen).toBe(false)
  overviewComposer.returnLaunch()
  expect(overviewComposer.state()).toMatchObject({
    isOpen: true,
    launch: undefined,
  })
})

test("only the first agent of the same machine is the launched agent", () => {
  overviewComposer.launch(LAUNCH)
  overviewComposer.setLaunchedAgent("m_1", "s1")
  expect(overviewComposer.state().launch?.agentId).toBeUndefined()
  overviewComposer.setLaunchedAgent("local", "s2")
  overviewComposer.setLaunchedAgent("local", "s3")
  expect(overviewComposer.state().launch?.agentId).toBe("s2")
})

test("the card never opens when the overview is not on the screen", () => {
  hideOverview()
  overviewComposer.open("/code/app")
  expect(overviewComposer.state().isOpen).toBe(false)
})
