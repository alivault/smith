type Palette = {
  light: string
  dark: string
  middle: string
  screen: [string, string, string]
  eyes: string
}

const PALETTES: Palette[] = [
  {
    light: "#fecccf",
    dark: "#bf4a5a",
    middle: "#f08a93",
    screen: ["#51393b", "#351f21", "#261113"],
    eyes: "#ffdadc",
  },
  {
    light: "#ffcebf",
    dark: "#be512d",
    middle: "#ef8f71",
    screen: ["#513a33", "#35201a", "#26120c"],
    eyes: "#fedcd1",
  },
  {
    light: "#fcd1b0",
    dark: "#af6100",
    middle: "#e69855",
    screen: ["#503c2d", "#332214", "#241407"],
    eyes: "#ffddc3",
  },
  {
    light: "#efd8aa",
    dark: "#977103",
    middle: "#d0a643",
    screen: ["#4d3f24", "#30250f", "#201704"],
    eyes: "#ffe1a3",
  },
  {
    light: "#d9e0b0",
    dark: "#767f04",
    middle: "#aab652",
    screen: ["#404427", "#262912", "#181a06"],
    eyes: "#e2ecab",
  },
  {
    light: "#c1e7c1",
    dark: "#2f8d39",
    middle: "#77c17a",
    screen: ["#314832", "#1a2c1b", "#0d1d0e"],
    eyes: "#c2f4c2",
  },
  {
    light: "#b0e9d4",
    dark: "#048c6d",
    middle: "#45c6a0",
    screen: ["#26493e", "#112c24", "#051d16"],
    eyes: "#abf8dc",
  },
  {
    light: "#a8e8ec",
    dark: "#05888e",
    middle: "#10c4cb",
    screen: ["#20484b", "#0c2c2e", "#011d1f"],
    eyes: "#9ef6fb",
  },
  {
    light: "#afe4fe",
    dark: "#0883ac",
    middle: "#45baec",
    screen: ["#2c4550", "#132a34", "#051b25"],
    eyes: "#c6ebfe",
  },
  {
    light: "#c6ddfe",
    dark: "#3976ce",
    middle: "#7aaefb",
    screen: ["#364253", "#1c2737", "#0e1928"],
    eyes: "#d6e6fe",
  },
  {
    light: "#d6d6ff",
    dark: "#7067cb",
    middle: "#a4a0f8",
    screen: ["#3f3f53", "#252437", "#171628"],
    eyes: "#e1e2fe",
  },
  {
    light: "#eecdf6",
    dark: "#9d56ad",
    middle: "#cf92dd",
    screen: ["#4a3a4e", "#2e2131", "#1f1322"],
    eyes: "#f7d8fe",
  },
  {
    light: "#fdcae1",
    dark: "#b54c84",
    middle: "#e78ab7",
    screen: ["#503944", "#331f29", "#24111b"],
    eyes: "#fed8e9",
  },
]

const CELL = 16

const SCREENS = [5.5, 4, 3].map(superellipse)

const EYES: ((x: number) => string)[] = [
  (x) => roundedRect(x, 8.5, 17, 4.2),
  (x) => roundedRect(x, 13, 13, 3),
  (x) => roundedRect(x, 14, 10, 5),
  (x) => roundedRect(x, 13, 13, 6.5),
  (x) => roundedRect(x, 10, 15, 2),
  (x) => `M${x - 7.5} 36a7.5 9 0 0 1 15 0z`,
  (x) => `M${x - 3.5} 24.5h7l3.5 7.5l-3.5 7.5h-7l-3.5-7.5z`,
  (x) => `M${x - 7} 37v-3a7 7.5 0 0 1 14 0v3h-4.5v-3a2.5 2.5 0 0 0-5 0v3z`,
]

function superellipse(exponent: number) {
  const points = Array.from({ length: 72 }, (_, index) => {
    const angle = (index / 72) * Math.PI * 2
    const along = (value: number, radius: number) =>
      (
        32 +
        radius * Math.sign(value) * Math.abs(value) ** (2 / exponent)
      ).toFixed(2)
    return `${along(Math.cos(angle), 24.7)} ${along(Math.sin(angle), 21.2)}`
  })
  return `M${points.join("L")}z`
}

function roundedRect(x: number, width: number, height: number, radius: number) {
  const across = width - 2 * radius
  const down = height - 2 * radius
  const corner = (dx: number, dy: number) =>
    `a${radius} ${radius} 0 0 1 ${dx} ${dy}`
  return [
    `M${x - width / 2 + radius} ${32 - height / 2}h${across}`,
    `${corner(radius, radius)}v${down}`,
    `${corner(-radius, radius)}h${-across}`,
    `${corner(-radius, -radius)}v${-down}`,
    `${corner(radius, -radius)}z`,
  ].join("")
}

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

function square(column: number, row: number) {
  return `M${column * CELL} ${row * CELL}h16v16h-16z`
}

function triangle(corner: number, column: number, row: number) {
  const x = column * CELL
  const y = row * CELL
  switch (corner) {
    case 0:
      return `M${x} ${y}h16l-16 16z`
    case 1:
      return `M${x} ${y}h16v16z`
    case 2:
      return `M${x + 16} ${y}v16h-16z`
    default:
      return `M${x} ${y}v16h16z`
  }
}

const MIRRORED_CORNER = [1, 0, 3, 2]

export type ProjectAvatarDrawing = {
  field: string
  quilt: { d: string; fill: string }[]
  screen: { d: string; colors: [string, string, string] }
  eyes: { d: string; fill: string }
}

export function projectAvatar(seed: string): ProjectAvatarDrawing {
  const next = stream(`quilt:${seed}`)
  const below = (n: number) => Math.floor(next() * n)
  const palette = PALETTES[below(PALETTES.length)]!
  const { light, dark, middle } = palette
  const squares = { [dark]: "", [middle]: "" }
  const triangles = { [dark]: "", [middle]: "" }
  for (let row = 0; row < 4; row++)
    for (let column = 0; column < 2; column++) {
      const corner = below(4)
      const [front, back] = below(3) ? [dark, middle] : [middle, dark]
      const hasBack = below(3) === 0
      if (hasBack)
        squares[back!] += square(column, row) + square(3 - column, row)
      triangles[front!] +=
        triangle(corner, column, row) +
        triangle(MIRRORED_CORNER[corner]!, 3 - column, row)
    }
  const eye = EYES[below(EYES.length)]!
  const gap = 10 + below(3)
  return {
    field: light,
    quilt: [squares, triangles].flatMap((paths) =>
      Object.entries(paths).flatMap(([fill, d]) => (d ? [{ d, fill }] : []))
    ),
    screen: {
      d: SCREENS[below(SCREENS.length)]!,
      colors: palette.screen,
    },
    eyes: { d: eye(32 - gap) + eye(32 + gap), fill: palette.eyes },
  }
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
