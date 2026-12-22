// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { expect, test, vi } from "vite-plus/test"
import { MachineProvider } from "@/lib/smith/machine-context"
import { smithQueryKeys } from "./query-keys"
import { ProjectFileContent } from "./right-sidebar-project-files"

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }))
// Keep the real file toolbar and mode switch; neither renderer owns the clipboard.
vi.mock("./markdown-renderer", () => ({
  MarkdownBlock: () => "Rendered preview",
}))
vi.mock("./project-file-editor", () => ({ default: () => "Source editor" }))

const content =
  "A paragraph wrapped\nacross two lines.  \n\ndef run():\n    value = 1  \n    print(value)\n\nrun()\n"

test.each(["prompt.md", "prompt.markdown", "plain.txt"])(
  "Copy file preserves %s exactly",
  async (path) => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal("isSecureContext", true)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    const client = new QueryClient()
    const props = {
      viewerContextId: "test",
      cwd: "/project",
      path,
      active: false,
    }
    client.setQueryData(
      smithQueryKeys.projectFileRead(props.viewerContextId, props.cwd, path),
      { content, version: "1" }
    )
    const div = document.createElement("div")
    const root = createRoot(div)
    async function copy() {
      const button = div.querySelector<HTMLButtonElement>(
        'button[aria-label="Copy file"],button[aria-label="Copied"]'
      )!
      await act(async () => button.click())
      expect(writeText.mock.calls).toEqual([[content]])
      expect(button.getAttribute("aria-label")).toBe("Copied")
      writeText.mockClear()
    }
    try {
      await act(async () =>
        root.render(
          createElement(
            QueryClientProvider,
            { client },
            createElement(MachineProvider, {
              machineId: "local",
              children: createElement(ProjectFileContent, props),
            })
          )
        )
      )
      if (path !== "plain.txt") {
        expect(div.textContent).toContain("Rendered preview")
        await copy()
        const source = Array.from(div.querySelectorAll("button")).find(
          (button) => button.textContent === "Source"
        )!
        await act(async () => source.click())
      }
      expect(div.textContent).toContain("Source editor")
      await copy()
    } finally {
      await act(async () => root.unmount())
      client.clear()
      Reflect.deleteProperty(navigator, "clipboard")
      vi.unstubAllGlobals()
    }
  }
)
