// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { expect, test, vi } from "vite-plus/test"
import { ImageLightbox, swipeSpeed, swipeTarget } from "./image-lightbox"

test("lightbox controls use the base size for zoom and the full source for download", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  )
  vi.stubGlobal(
    "Image",
    class {
      async decode() {}
    }
  )
  const root = createRoot(document.createElement("div"))
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    imageSrc: "/preview",
    fullImageSrc: "/original",
    title: "Screenshot",
    imageAlt: "Screenshot",
  }
  try {
    await act(async () => root.render(createElement(ImageLightbox, props)))
    const image = document.querySelector("img")!
    Object.defineProperties(image, {
      naturalWidth: { value: 1200 },
      naturalHeight: { value: 800 },
      offsetWidth: { value: 600 },
      offsetHeight: { value: 400 },
    })
    await act(async () => {
      image.dispatchEvent(new Event("load"))
    })
    const level = () =>
      document.querySelector('[aria-label="Zoom level"]')?.textContent
    const click = async (label: string) =>
      act(async () =>
        document
          .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
          .click()
      )
    expect(level()).toBe("50%")
    const wheel = async (options: WheelEventInit) => {
      const event = new WheelEvent("wheel", {
        ...options,
        bubbles: true,
        cancelable: true,
      })
      await act(async () => {
        image.dispatchEvent(event)
      })
      expect(event.defaultPrevented).toBe(true)
    }
    await wheel({ deltaY: -100 })
    expect(level()).toBe("64%")
    await wheel({ shiftKey: true, deltaY: 40 })
    expect(image.style.transform).toContain("0px, -40px")
    await wheel({ shiftKey: true, deltaX: 40 })
    expect(image.style.transform).toContain("0px, -80px")
    expect(level()).toBe("64%")
    await wheel({ deltaY: 100 })
    expect(level()).toBe("50%")
    await click("Zoom in")
    expect(level()).toBe("63%")
    await click("Zoom out")
    expect(level()).toBe("50%")
    await click("Actual size")
    expect(level()).toBe("100%")
    const link = document.querySelector("a[download]")!
    expect(link.getAttribute("href")).toBe("/original")
    await click("Fit to window")
    expect(level()).toBe("50%")
    await act(async () =>
      root.render(
        createElement(ImageLightbox, {
          ...props,
          fullImageSrc: null,
          downloadName: "diagram.png",
        })
      )
    )
    expect(link.getAttribute("href")).toBe("/preview")
    expect(link.getAttribute("download")).toBe("diagram.png")
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

test("a swipe goes to the next image by a flick or past the middle", () => {
  // A flick, also a short one.
  expect(swipeTarget(-40, -0.8, 390)).toBe(1)
  expect(swipeTarget(40, 0.8, 390)).toBe(-1)
  // A slow drag needs half of the width.
  expect(swipeTarget(-150, -0.05, 390)).toBe(0)
  expect(swipeTarget(-220, 0, 390)).toBe(1)
  // A flick back cancels it.
  expect(swipeTarget(-300, 0.8, 390)).toBe(0)
})

test("the speed of a swipe is that of its last part", () => {
  const samples = [
    { time: 0, x: 0 },
    { time: 150, x: 200 },
    { time: 200, x: 190 },
  ]
  expect(swipeSpeed(samples, 200)).toBe(-0.2)
  // The finger rested before it left.
  expect(swipeSpeed(samples, 500)).toBe(0)
})
