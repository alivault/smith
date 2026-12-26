import { useSheet } from "@earendil-works/pi-roam/v1/web"
import { useEffect, useRef, useState } from "react"
import { ImageLightbox, type LightboxPicture } from "../ui/image-lightbox.tsx"

/** What a widget posts to its parent, and what it hears as another one shows. */
const channel = "smith.pictures"
const sheetId = "pictures"

/** Untrusted: a widget's script wrote it. Only pictures that load nothing. */
function read(value: unknown): LightboxPicture[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 200).flatMap((each, i) => {
    const { src, caption } = (each ?? {}) as Record<string, unknown>
    const type =
      typeof src === "string" && /^data:image\/([a-z]+)/.exec(src)?.[1]
    if (!type) return []
    return {
      src: src as string,
      caption: typeof caption === "string" ? caption.slice(0, 500) : "",
      name: `picture-${i + 1}.${type === "jpeg" ? "jpg" : type}`,
    }
  })
}

/**
 * A widget is a sandboxed frame, so it can't fill the window. One the person
 * pressed in may ask for its pictures in Smith's lightbox:
 * `parent.postMessage({ channel: "smith.pictures", pictures, index }, "*")`.
 */
export function WidgetPictures() {
  const sheet = useSheet()
  const { open } = sheet
  const [pictures, setPictures] = useState<LightboxPicture[]>([])
  const [index, setIndex] = useState(0)
  const from = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const hear = ({ data, source }: MessageEvent) => {
      if (data?.channel !== channel) return
      const frame = document.activeElement
      if (
        !(frame instanceof HTMLIFrameElement) ||
        !frame.matches("[data-html-widgets-frame]") ||
        frame.contentWindow !== source
      )
        return
      const pictures = read(data.pictures)
      if (!pictures[data.index]) return
      from.current = frame
      setPictures(pictures)
      setIndex(data.index)
      open(sheetId)
    }
    addEventListener("message", hear)
    return () => removeEventListener("message", hear)
  }, [open])
  if (!sheet.isOpen(sheetId)) return null
  return (
    <ImageLightbox
      pictures={pictures}
      index={index}
      onIndexChange={(index) => {
        setIndex(index)
        from.current?.contentWindow?.postMessage({ channel, index }, "*")
      }}
      onClose={sheet.close}
    />
  )
}
