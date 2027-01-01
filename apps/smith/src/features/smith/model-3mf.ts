import { zipEntries } from "@/features/smith/zip-entries"

export type ModelTransform = Array<number>

export type Model3mfPart = {
  objectKey: string
  transform?: ModelTransform
}

export type Model3mfMesh = {
  positions: Float32Array<ArrayBuffer>
  indices: Uint32Array<ArrayBuffer>
}

export type Model3mfObject = {
  mesh?: Model3mfMesh
  color?: string
  parts: Array<Model3mfPart>
}

export type Model3mf = {
  objects: Map<string, Model3mfObject>
  items: Array<Model3mfPart>
}

const LESS = 60
const GREATER = 62
const EQUALS = 61
const SPACE = 32
const MINUS = 45
const DOT = 46
const LETTER_E = 101
const CAPITAL_E = 69
const LETTER_T = 116
const LETTER_V = 118
const LETTER_X = 120
const DIGIT_0 = 48
const DIGIT_9 = 57
const VERTEX_NAME_LENGTH = 6
const TRIANGLE_NAME_LENGTH = 8
const TRANSFORM_LENGTH = 12

export async function read3mf(data: ArrayBuffer): Promise<Model3mf> {
  const model: Model3mf = { objects: new Map(), items: [] }
  for (const entry of zipEntries(data)) {
    if (!entry.name.toLowerCase().endsWith(".model")) continue
    await read3mfModel(entry.name, entry.stream(), model)
  }
  return model
}

export async function read3mfModel(
  file: string,
  stream: ReadableStream<Uint8Array>,
  model: Model3mf
) {
  const reader = createModelReader(filePath(file), model)
  const chunks = stream.getReader()
  let rest = new Uint8Array(0)
  for (;;) {
    const { done, value } = await chunks.read()
    if (done) return
    rest = reader.read(joined(rest, value))
  }
}

function joined(rest: Uint8Array<ArrayBuffer>, chunk: Uint8Array) {
  const data = new Uint8Array(rest.length + chunk.length)
  data.set(rest)
  data.set(chunk, rest.length)
  return data
}

function filePath(path: string) {
  return path.replace(/^\/+/, "").toLowerCase()
}

function createModelReader(file: string, model: Model3mf) {
  const colorGroups = new Map<string, Array<string>>()
  const positions = growingArray(Float32Array)
  const indices = growingArray(Uint32Array)
  const numbers = new Float64Array(3)
  let object: Model3mfObject | undefined
  let colors: Array<string> = []

  const partOf = (attributes: Map<string, string>): Model3mfPart => ({
    objectKey: `${filePath(attributes.get("path") ?? file)}#${attributes.get("objectid")}`,
    transform: transformOf(attributes.get("transform")),
  })

  const readTag = (tag: string) => {
    const name = /^\/?(?:[\w.-]+:)?([\w.-]+)/.exec(tag)?.[1]
    if (tag.startsWith("/")) {
      if (name === "mesh" && object && indices.length() > 0)
        object.mesh = { positions: positions.take(), indices: indices.take() }
      if (name === "object") object = undefined
      return
    }
    const attributes = attributesOf(tag)
    if (name === "object") {
      object = { parts: [], color: colorOf(attributes) }
      model.objects.set(`${file}#${attributes.get("id")}`, object)
    } else if (name === "mesh") {
      positions.clear()
      indices.clear()
    } else if (name === "component") object?.parts.push(partOf(attributes))
    else if (name === "item") model.items.push(partOf(attributes))
    else if (name === "basematerials" || name === "colorgroup") {
      colors = []
      colorGroups.set(attributes.get("id") ?? "", colors)
    } else if (name === "base" || name === "color")
      colors.push(
        attributes.get("displaycolor") ?? attributes.get("color") ?? ""
      )
  }

  const colorOf = (attributes: Map<string, string>) => {
    const group = colorGroups.get(attributes.get("pid") ?? "")
    const color = group?.[Number(attributes.get("pindex") ?? 0)]
    return color && /^#[0-9a-f]{6}/i.test(color) ? color.slice(0, 7) : undefined
  }

  return {
    read(data: Uint8Array<ArrayBuffer>) {
      let at = 0
      for (;;) {
        const start = data.indexOf(LESS, at)
        if (start < 0) return new Uint8Array(0)
        const end = data.indexOf(GREATER, start)
        if (end < 0) return data.slice(start)
        const first = data[start + 1]
        if (first === LETTER_V && isNameEnd(data, start, VERTEX_NAME_LENGTH)) {
          readNumbers(data, start + VERTEX_NAME_LENGTH, end, LETTER_X, numbers)
          positions.push(numbers)
        } else if (
          first === LETTER_T &&
          isNameEnd(data, start, TRIANGLE_NAME_LENGTH)
        ) {
          readNumbers(data, start + TRIANGLE_NAME_LENGTH, end, 0, numbers)
          indices.push(numbers)
        } else readTag(new TextDecoder().decode(data.subarray(start + 1, end)))
        at = end + 1
      }
    },
  }
}

function isNameEnd(data: Uint8Array, start: number, length: number) {
  return data[start + length + 1]! <= SPACE
}

function readNumbers(
  data: Uint8Array,
  from: number,
  to: number,
  firstLetter: number,
  numbers: Float64Array
) {
  numbers.fill(0)
  let at = from
  for (;;) {
    at = data.indexOf(EQUALS, at)
    if (at < 0 || at >= to) return
    const slot = firstLetter
      ? data[at - 1]! - firstLetter
      : data[at - 2] === LETTER_V
        ? data[at - 1]! - DIGIT_0 - 1
        : -1
    const quote = data[at + 1]!
    if (slot >= 0 && slot < numbers.length)
      numbers[slot] = numberAt(data, at + 2)
    at = data.indexOf(quote, at + 2) + 1
    if (at === 0) return
  }
}

function numberAt(data: Uint8Array, from: number) {
  let at = from
  const isNegative = data[at] === MINUS
  if (isNegative) at += 1
  let digits = 0
  let power = 0
  let isFraction = false
  for (; ; at += 1) {
    const byte = data[at]!
    if (byte >= DIGIT_0 && byte <= DIGIT_9) {
      digits = digits * 10 + byte - DIGIT_0
      if (isFraction) power -= 1
    } else if (byte === DOT) isFraction = true
    else break
  }
  if (data[at] === LETTER_E || data[at] === CAPITAL_E)
    power += exponentAt(data, at + 1)
  const value = power < 0 ? digits / 10 ** -power : digits * 10 ** power
  return isNegative ? -value : value
}

function exponentAt(data: Uint8Array, from: number) {
  let at = from
  const isNegative = data[at] === MINUS
  if (data[at]! < DIGIT_0) at += 1
  let exponent = 0
  for (; data[at]! >= DIGIT_0 && data[at]! <= DIGIT_9; at += 1)
    exponent = exponent * 10 + data[at]! - DIGIT_0
  return isNegative ? -exponent : exponent
}

function attributesOf(tag: string) {
  const attributes = new Map<string, string>()
  for (const [, name, , value] of tag.matchAll(
    /(?:[\w.-]+:)?([\w.-]+)\s*=\s*(["'])(.*?)\2/gs
  ))
    if (name && value !== undefined && !attributes.has(name))
      attributes.set(name, value)
  return attributes
}

function transformOf(value: string | undefined) {
  const numbers = value?.trim().split(/\s+/).map(Number)
  return numbers?.length === TRANSFORM_LENGTH && numbers.every(Number.isFinite)
    ? numbers
    : undefined
}

function growingArray<
  T extends Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>,
>(ArrayType: new (length: number) => T) {
  let values = new ArrayType(3 * 1024)
  let length = 0
  return {
    length: () => length,
    clear() {
      length = 0
    },
    push(numbers: Float64Array) {
      if (length + numbers.length > values.length) {
        const larger = new ArrayType(values.length * 2)
        larger.set(values)
        values = larger
      }
      values.set(numbers, length)
      length += numbers.length
    },
    take: () => values.slice(0, length) as T,
  }
}
