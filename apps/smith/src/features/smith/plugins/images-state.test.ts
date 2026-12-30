import { expect, test } from "vite-plus/test"

import {
  catalogImageUrl,
  groupImages,
  imageName,
  isTall,
  requestTime,
  tileFit,
  tileRatio,
  turnImages,
  turnsWith,
  wholeRatio,
  withoutNewer,
  withPage,
  withStar,
  type CatalogImage,
  type Catalog,
} from "./images-state"

const image = (id: string, more: Partial<CatalogImage> = {}): CatalogImage => ({
  id,
  agentId: "s2",
  entryId: id.split(":")[0],
  index: id.split(":")[1],
  source: "agent",
  starred: false,
  ...more,
})
const page = (
  images: Array<CatalogImage>,
  requests: Catalog["requests"] = []
): Catalog => ({
  images,
  requests,
  total: 9,
  all: 9,
})

test("pages join: a group goes on over a page, an image counts once", () => {
  const first = {
    ...page(
      [
        image("30:0", { request: "20" }),
        image("22:0", { request: "20" }),
        image("22:1", { request: "20" }),
      ],
      [{ id: "20", text: "Darker" }]
    ),
    next: "22:1",
  }
  const joined = withPage(
    first,
    page(
      [
        image("22:1", { request: "20" }),
        image("21:0", { request: "20" }),
        image("8:0", { request: "3" }),
      ],
      [
        { id: "20", text: "Darker" },
        { id: "3", text: "Start" },
      ]
    )
  )
  expect(joined.next).toBeUndefined()
  expect(
    groupImages(joined.images, joined.requests).map((group) => [
      group.request?.text,
      group.images.map(({ id }) => id),
    ])
  ).toEqual([
    ["Darker", ["30:0", "22:0", "22:1", "21:0"]],
    ["Start", ["8:0"]],
  ])
  expect(groupImages([image("1:0")], [])).toHaveLength(1)
})

test("new images wait while an older one is held", () => {
  const images = [image("30:0"), image("22:0"), image("22:1"), image("8:0")]
  expect(withoutNewer(images, null)).toBe(images)
  expect(withoutNewer(images, 22).map(({ id }) => id)).toEqual([
    "22:0",
    "22:1",
    "8:0",
  ])
  // The held image itself can go, as with an edit of a message.
  expect(withoutNewer(images, 25)).toHaveLength(3)
  expect(withoutNewer(images, 1)).toEqual([])
})

test("a star changes only its image", () => {
  const before = page([image("30:0"), image("22:0")])
  const after = withStar(before, "22:0", true)!
  expect(after.images.map(({ starred }) => starred)).toEqual([false, true])
  expect(after.images[0]).toBe(before.images[0])
  expect(withStar(undefined, "1:0", true)).toBeUndefined()
})

test("the time of a message has its day", () => {
  const at = new Date(2026, 2, 1, 14, 5).getTime()
  const on = (year: number, month: number, day: number) =>
    requestTime(at, new Date(year, month, day, 1).getTime())
  expect(on(2026, 2, 1)).toMatch(/^Today, .*05/)
  expect(on(2026, 2, 2)).toMatch(/^Yesterday, .*05/)
  expect(on(2026, 2, 3)).toMatch(/Mar.*05/)
  expect(on(2026, 2, 3)).not.toContain("2026")
  expect(on(2027, 0, 1)).toContain("2026")
})

test("names: the file, the title, or where the image comes from", () => {
  expect(imageName(image("1:0", { path: "/a/cmp-dark.png" }))).toBe(
    "cmp-dark.png"
  )
  expect(imageName(image("1:0", { path: "C:\\a\\b.png" }))).toBe("b.png")
  expect(imageName(image("1:0", { title: "The plan", tool: "show" }))).toBe(
    "The plan"
  )
  expect(imageName(image("1:0", { source: "user" }))).toBe("Your image")
  expect(imageName(image("1:0", { source: "user", tool: "ask_user" }))).toBe(
    "Your answer"
  )
  expect(imageName(image("1:0", { tool: "browser" }))).toBe(
    "Screenshot · browser"
  )
})

test("a tile keeps the ratio of its image within limits", () => {
  expect(tileRatio({ width: 1600, height: 1000 })).toBe(1.6)
  expect(tileRatio({ width: 780, height: 8000 })).toBe(4 / 5)
  expect(tileRatio({ width: 3000, height: 100 })).toBe(2)
  expect(tileRatio({})).toBe(4 / 3)
  const cover = "object-cover object-top"
  expect(tileFit({ width: 64, height: 64 })).toBe("object-scale-down")
  expect(tileFit({ width: 64, height: 900 })).toBe(cover)
  expect(tileFit({ width: 3000, height: 100 })).toBe("object-contain")
  expect(tileFit({})).toBe(cover)
})

test("the address of an image", () => {
  expect(catalogImageUrl(image("7:details"))).toBe(
    "/api/agent-image/s2/7/details"
  )
})

test("a turn has your images, one image for each file, and each subagent", () => {
  const sub = { agentId: "s9", subagent: "Review" }
  const turn = turnImages([
    image("9:0", { path: "/a.png" }),
    image("8:0", { ...sub, path: "/a.png" }),
    image("7:0", { ...sub, path: "/b.png" }),
    image("6:0", { ...sub, path: "/a.png" }),
    image("5:0", { path: "/b.png" }),
    image("4:0", { path: "/a.png" }),
    // Screenshots of a browser have no file: each one counts.
    image("3:0", { title: "localhost" }),
    image("2:0", { title: "localhost" }),
    image("1:0", { source: "user" }),
    image("1:1", { source: "user" }),
  ])
  const ids = (images: Array<CatalogImage>) => images.map(({ id }) => id)
  expect(ids(turn.yours)).toEqual(["1:0", "1:1"])
  expect(turn.agent.map(({ versions }) => ids(versions))).toEqual([
    ["9:0", "4:0"],
    ["5:0"],
    ["3:0"],
    ["2:0"],
  ])
  expect(turn.subagents).toHaveLength(1)
  expect(turn.subagents[0]).toMatchObject({ title: "Review", count: 3 })
  expect(turn.subagents[0].stacks.map(({ image }) => image.id)).toEqual([
    "8:0",
    "7:0",
  ])
})

test("the list of turns finds a message by its words", () => {
  const turns = [
    { id: "2", text: "Make the Button blue", count: 1 },
    { id: "1", text: "Move the button", count: 3 },
  ]
  expect(turnsWith(turns, " ")).toBe(turns)
  expect(turnsWith(turns, "button blue").map(({ id }) => id)).toEqual(["2"])
  expect(turnsWith(turns, "red")).toEqual([])
})

test("a whole image keeps its shape, within limits", () => {
  expect(wholeRatio({ width: 1600, height: 400 })).toBe(4)
  expect(wholeRatio({ width: 390, height: 780 })).toBe(0.5)
  expect(wholeRatio({ width: 39, height: 844 })).toBe(0.5)
  expect(isTall({ width: 390, height: 844 })).toBe(true)
  expect(isTall({ width: 844, height: 390 })).toBe(false)
  expect(wholeRatio({})).toBe(4 / 3)
})
