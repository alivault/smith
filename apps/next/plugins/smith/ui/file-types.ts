// Smith's file icons. The managed copy holds only this part of the package.
import {
  createFileTreeIconResolver,
  getBuiltInFileIconColor,
  getBuiltInSpriteSheet,
} from "@pierre/trees"

const resolver = createFileTreeIconResolver({ set: "complete", colored: true })
export type FileType = { symbol: string; box: string; color?: string }
export function fileType(name: string): FileType {
  const icon = resolver.resolveIcon("file-tree-icon-file", name)
  const color = icon.token ? getBuiltInFileIconColor(icon.token) : undefined
  return {
    symbol: icon.name.replace(/^#/, ""),
    box: icon.viewBox ?? `0 0 ${icon.width ?? 16} ${icon.height ?? 16}`,
    ...(color ? { color } : {}),
  }
}
export const sprite = () => getBuiltInSpriteSheet("complete")
