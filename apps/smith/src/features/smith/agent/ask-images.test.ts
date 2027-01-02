import { describe, expect, it } from "vite-plus/test"

import {
  optionImageRatio,
  questionImages,
} from "@/features/smith/agent/ask-images"

describe("questionImages", () => {
  const imageFiles = {
    "now.png": { url: "/now" },
    "out/a.png": { url: "/a", width: 10, height: 20 },
    "b.png": { url: "/b" },
  }

  it("lists the images of the question, then those of the options", () => {
    expect(
      questionImages({
        images: ["now.png"],
        options: [
          { label: "A", image: "out/a.png" },
          { label: "Neither" },
          { label: "B", image: "b.png" },
        ],
        imageFiles,
      })
    ).toEqual([
      { url: "/now", label: "now.png" },
      { url: "/a", width: 10, height: 20, label: "A", option: 0 },
      { url: "/b", label: "B", option: 2 },
    ])
  })

  it("leaves out images without a copy", () => {
    const options = [{ label: "A", image: "a.png" }]
    expect(questionImages({ images: ["x.png"], options, imageFiles })).toEqual(
      []
    )
    expect(questionImages({ options })).toEqual([])
  })
})

describe("optionImageRatio", () => {
  const image = { url: "/a", label: "A", option: 0 }

  it("takes the shape of the first option, within limits", () => {
    expect(optionImageRatio([{ ...image, width: 300, height: 200 }])).toBe(1.5)
    expect(optionImageRatio([{ ...image, width: 390, height: 844 }])).toBe(0.75)
    expect(optionImageRatio([{ ...image, width: 900, height: 90 }])).toBe(2)
    expect(optionImageRatio([image])).toBe(4 / 3)
  })
})
