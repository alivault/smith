const PALETTES = [
  ["#5dd3ee", "#e63471", "#30194e"],
  ["#5dd3ee", "#ee7d2b", "#2e223c"],
  ["#85c6f4", "#e63471", "#3c1044"],
  ["#85c6f4", "#355be6", "#111b4d"],
  ["#caec4a", "#355be6", "#111b4d"],
  ["#c6eb1f", "#e63471", "#3c1044"],
  ["#6eecbb", "#7850e7", "#2b1455"],
  ["#4ed987", "#c81972", "#23272a"],
  ["#ee73ae", "#31b3dc", "#202354"],
  ["#f18ebf", "#7850e7", "#2b1455"],
  ["#f19c40", "#355be6", "#131d59"],
  ["#ee786e", "#139d8a", "#053c3b"],
  ["#f7d046", "#7850e7", "#28124e"],
  ["#f9e05f", "#355be6", "#111b4d"],
  ["#b49df2", "#ee7d2b", "#3d1b39"],
  ["#4ed987", "#355be6", "#111b4d"],
] as const

const CELL = 16

function stream(seed: string) {
  let h1 = 1779033703
  let h2 = 3144134277
  let h3 = 1013904242
  let h4 = 2773480762
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }
  let a = Math.imul(h3 ^ (h1 >>> 18), 597399067) >>> 0
  let b = Math.imul(h4 ^ (h2 >>> 22), 2869860233) >>> 0
  let c = Math.imul(h1 ^ (h3 >>> 17), 951274213) >>> 0
  let d = Math.imul(h2 ^ (h4 >>> 19), 2716044179) >>> 0
  const next = () => {
    const t = (((a + b) | 0) + d) | 0
    d = (d + 1) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    c = (c + t) | 0
    return (t >>> 0) / 4294967296
  }
  for (let i = 0; i < 12; i++) next()
  return next
}

function tile(kind: number, column: number, row: number, mirrored: boolean) {
  const x = column * CELL
  const y = row * CELL
  const turn = mirrored ? ([0, 2, 1, 4, 3][kind] ?? kind) : kind
  switch (turn) {
    case 0:
      return `M${x} ${y}h16v16h-16z`
    case 1:
      return `M${x} ${y + 16}a16 16 0 0 1 16-16v16z`
    case 2:
      return `M${x} ${y}a16 16 0 0 1 16 16h-16z`
    case 3:
      return `M${x} ${y}h16a16 16 0 0 1-16 16z`
    case 4:
      return `M${x} ${y}h16v16a16 16 0 0 1-16-16z`
    case 5:
      return `M${x} ${y + 8}a8 8 0 0 1 16 0a8 8 0 0 1-16 0z`
    default:
      return ""
  }
}

export type ProjectAvatarDrawing = {
  field: string
  layers: { d: string; fill: string }[]
}

export function projectAvatar(seed: string): ProjectAvatarDrawing {
  const next = stream(`tiles:${seed}`)
  const below = (n: number) => Math.floor(next() * n)
  const [field, shape, ink] = PALETTES[below(PALETTES.length)] ?? PALETTES[0]
  const accent = (PALETTES[below(PALETTES.length)] ?? PALETTES[0])[1]
  const fills = [shape, ink, "#fff", accent]
  const paths = fills.map(() => "")
  for (let row = 0; row < 4; row++)
    for (let column = 0; column < 2; column++) {
      const isBehindEyes = row === 1 && column === 1
      const kind = isBehindEyes ? 0 : below(7)
      const fill = isBehindEyes ? 0 : ([0, 0, 1, 2, 3][below(5)] ?? 0)
      paths[fill] +=
        tile(kind, column, row, false) + tile(kind, 3 - column, row, true)
    }
  const layers = paths.flatMap((d, index) =>
    d ? [{ d, fill: fills[index] ?? shape }] : []
  )
  const eyes = below(3)
  if (eyes === 0)
    layers.push(
      { d: "M19 20h10v8h-10zM35 20h10v8h-10z", fill: ink },
      { d: "M22 22h4v4h-4zM38 22h4v4h-4z", fill: field }
    )
  else if (eyes === 1)
    layers.push(
      { d: "M18 21h28v6h-28z", fill: ink },
      { d: `M${20 + below(4) * 5} 23h8v2h-8z`, fill: field }
    )
  else layers.push({ d: "M18 22h10v4h-10zM36 22h10v4h-10z", fill: ink })
  return { field, layers }
}

export type AvatarOwner = { id?: string; family?: string }

export function avatarSeed(
  machineId: string,
  project: string,
  agent?: AvatarOwner
) {
  if (!agent) return `${machineId}:${project.replace(/[\\/]+$/, "")}`
  const id = agent.family ?? agent.id
  const isTemporary = !id || id.includes(":")
  return isTemporary ? undefined : `${machineId}:${id}`
}
