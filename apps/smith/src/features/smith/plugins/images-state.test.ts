import { expect, test } from "vite-plus/test"

import {
  catalogImageUrl,
  groupImages,
  imageName,
  requestTime,
  tileFit,
  tileRatio,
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
  counts: { all: 9, agent: 9, subagents: 0, user: 0, starred: 0 },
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

test("a time has its day when it was not today", () => {
  const at = new Date(2026, 3, 9, 14, 5).getTime()
  const today = requestTime(at, new Date(2026, 3, 9, 20).getTime())
  const later = requestTime(at, new Date(2026, 3, 10, 1).getTime())
  expect(today).toMatch(/05/)
  expect(later).toContain(today)
  expect(later.length).toBeGreaterThan(today.length)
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
