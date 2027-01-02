import * as React from "react"
import { CheckIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { imageBoxStyle } from "@/features/smith/conversation-images"
import { ImageLightbox } from "@/features/smith/image-lightbox"
import { machineApiUrl } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

export type QuestionImageFile = {
  url: string
  width?: number
  height?: number
}

export type QuestionImage = QuestionImageFile & {
  label: string
  option?: number
}

export function questionImages({
  images = [],
  options = [],
  imageFiles = {},
}: {
  images?: Array<string>
  options?: Array<{ label: string; image?: string }>
  imageFiles?: Record<string, QuestionImageFile>
}): Array<QuestionImage> {
  return [
    ...images.map((path) => ({ path, label: path.split("/").at(-1) || path })),
    ...options.map(({ image, label }, option) => ({
      path: image,
      label,
      option,
    })),
  ].flatMap(({ path, ...image }) => {
    const file = path === undefined ? undefined : imageFiles[path]
    return file ? [{ ...file, ...image }] : []
  })
}

const GalleryContext = React.createContext<{
  images: Array<QuestionImage>
  open: (image: QuestionImage) => void
}>({ images: [], open: () => {} })

export function useOptionImage() {
  const { images } = React.useContext(GalleryContext)
  return (option: number) => images.find((image) => image.option === option)
}

export function useImageOptionsClass() {
  const { images } = React.useContext(GalleryContext)
  const count = images.filter(({ option }) => option !== undefined).length
  if (count === 0) return undefined
  return count === 2 || count === 4
    ? "grid grid-cols-2"
    : "grid grid-cols-[repeat(auto-fill,minmax(max(9.5rem,(100%-1.1rem)/3),1fr))]"
}

export function optionImageRatio(images: Array<QuestionImage>) {
  const first = images.find(({ option }) => option !== undefined)
  if (!first?.width || !first.height) return 4 / 3
  return Math.min(2, Math.max(3 / 4, first.width / first.height))
}

export function QuestionGallery({
  children,
  images,
  chosen,
  onChoose,
}: {
  children: React.ReactNode
  images: Array<QuestionImage>
  chosen?: (option: number) => boolean
  onChoose?: (option: number) => boolean
}) {
  const machineId = useMachineId()
  const [open, setOpen] = React.useState(false)
  const [index, setIndex] = React.useState(0)
  const [checked, setChecked] = React.useState(false)
  const show = (next: number) => {
    const option = images[next]?.option
    setIndex(next)
    setChecked(option !== undefined && Boolean(chosen?.(option)))
  }
  const image = images[index]
  const choose =
    onChoose && image?.option !== undefined
      ? () => {
          if (onChoose(image.option!)) setOpen(false)
          else setChecked(Boolean(chosen?.(image.option!)))
        }
      : undefined
  const src = (item: QuestionImage) => machineApiUrl(machineId, item.url)
  return (
    <GalleryContext
      value={{
        images,
        open: (item) => {
          show(images.indexOf(item))
          setOpen(true)
        },
      }}
    >
      {children}
      {image ? (
        <ImageLightbox
          open={open}
          onOpenChange={setOpen}
          title={image.label}
          caption={image.label}
          imageAlt={image.label}
          imageSrc={src(image)}
          index={index}
          count={images.length}
          onIndexChange={show}
          imageAt={(at) => {
            const item = images[at]
            return item
              ? {
                  key: `${at}`,
                  src: src(item),
                  fullSrc: null,
                  alt: item.label,
                }
              : null
          }}
          onEnter={choose}
          actions={
            choose ? (
              <Button
                data-choose-image
                aria-pressed={checked}
                variant={checked ? "secondary" : "default"}
                onClick={choose}
              >
                {checked ? <CheckIcon /> : null}
                {checked ? "Chosen" : "Choose"}
              </Button>
            ) : undefined
          }
        />
      ) : null}
    </GalleryContext>
  )
}

function ImageButton({
  image,
  className,
  style,
  children,
}: {
  image: QuestionImage
  className?: string
  style?: React.CSSProperties
  children: React.ReactNode
}) {
  const { open } = React.useContext(GalleryContext)
  return (
    <button
      type="button"
      data-question-image
      aria-label={`View ${image.label}`}
      className={cn(
        "block cursor-zoom-in overflow-hidden transition-opacity outline-none hover:opacity-90 focus-visible:ring-3 focus-visible:ring-ring/50",
        className
      )}
      style={style}
      onClick={() => open(image)}
    >
      {children}
    </button>
  )
}

export function OptionImage({ image }: { image: QuestionImage }) {
  const machineId = useMachineId()
  const { images } = React.useContext(GalleryContext)
  return (
    <ImageButton
      image={image}
      className="relative z-20 w-full rounded-md border bg-muted/60"
      style={{ aspectRatio: optionImageRatio(images) }}
    >
      <img
        src={machineApiUrl(machineId, image.url)}
        alt=""
        draggable={false}
        decoding="async"
        className="size-full object-contain"
      />
    </ImageButton>
  )
}

export function QuestionPictures() {
  const machineId = useMachineId()
  const { images } = React.useContext(GalleryContext)
  const pictures = images.filter(({ option }) => option === undefined)
  if (pictures.length === 0) return null
  const maxHeight = pictures.length > 1 ? 12 : 20
  return (
    <div className="flex flex-wrap gap-2">
      {pictures.map((image) => (
        <ImageButton
          key={image.label + image.url}
          image={image}
          className="max-w-full rounded-lg border bg-background/80"
        >
          <img
            src={machineApiUrl(machineId, image.url)}
            alt={image.label}
            draggable={false}
            decoding="async"
            className="block max-w-full object-contain"
            style={{
              maxHeight: `${maxHeight}rem`,
              ...imageBoxStyle(image, maxHeight),
            }}
          />
        </ImageButton>
      ))}
    </div>
  )
}
