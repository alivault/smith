import { expect, test } from "vite-plus/test"

import { plainWords } from "@/lib/smith/plain-words"

test("markdown becomes its plain words, also when it is cut off", () => {
  expect(plainWords("**The new intro is live on https://a.b.** See")).toBe(
    "The new intro is live on https://a.b. See"
  )
  expect(plainWords("from [#2115](https://x.y/z) and [the lo")).toBe(
    "from #2115 and [the lo"
  )
  expect(plainWords("a [link](https://cut")).toBe("a link")
  expect(plainWords("## Done\n\n- one\n- two\n```\ncode")).toBe("Done one two")
  expect(plainWords("_very_ `snake_case_name` __init__.py")).toBe(
    "very snake_case_name init.py"
  )
})
