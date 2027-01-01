import { describe, expect, test } from "vite-plus/test"

import {
  materialFileOf,
  MODEL_PART_BASE,
  modelPartUrl,
} from "@/features/smith/model-parts"

const partOf = (name: string) =>
  modelPartUrl(`${MODEL_PART_BASE}${name}`, "/work/ship", (path) => path)

describe("the files that belong to a 3D model", () => {
  test("come from the folder of the model", () => {
    expect(partOf("ship.bin")).toBe("/work/ship/ship.bin")
    expect(partOf("./textures/hull%20red.png")).toBe(
      "/work/ship/textures/hull red.png"
    )
    expect(partOf("../shared/a.png")).toBe("/work/shared/a.png")
    expect(partOf("textures\\hull.png")).toBe("/work/ship/textures/hull.png")
  })

  test("keep a percent sign that is not a code", () => {
    expect(partOf("100%.png")).toBe("/work/ship/100%.png")
  })

  test("never come from the internet", () => {
    const load = (url: string) => modelPartUrl(url, "/work", (path) => path)
    expect(load("https://example.com/a.png")).toBe("data:,")
    expect(load("//example.com/a.png")).toBe("data:,")
    expect(load("data:image/png;base64,AA")).toBe("data:image/png;base64,AA")
    expect(load("blob:http://localhost/1")).toBe("blob:http://localhost/1")
  })

  test("an obj names its material file", () => {
    expect(materialFileOf("# a\r\nmtllib my ship.mtl\r\nv 0 0 0")).toBe(
      "my ship.mtl"
    )
    expect(materialFileOf("v 0 0 0")).toBeUndefined()
  })
})
