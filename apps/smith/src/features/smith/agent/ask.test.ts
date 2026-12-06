import { describe, expect, it } from "vite-plus/test"

import { answeredChoices } from "@/features/smith/agent/ask"

const options = [
  { label: "Yes (Recommended)" },
  { label: "No" },
  { label: "Later" },
]

describe("answeredChoices", () => {
  it("checks the chosen label of a choice", () => {
    const result = answeredChoices(options, "No")
    expect([...result.chosen]).toEqual(["No"])
    expect(result.other).toEqual([])
  })

  it("checks each chosen label of a multi answer, also with commas", () => {
    const result = answeredChoices(
      [{ label: "A, with a comma" }, { label: "B" }],
      ["A, with a comma", "B"]
    )
    expect([...result.chosen]).toEqual(["A, with a comma", "B"])
  })

  it("keeps a typed answer that no option has", () => {
    const result = answeredChoices(options, ["Later", "Something else"])
    expect([...result.chosen]).toEqual(["Later"])
    expect(result.other).toEqual(["Something else"])
  })
})
