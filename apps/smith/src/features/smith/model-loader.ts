import {
  BufferAttribute,
  BufferGeometry,
  Group,
  LoadingManager,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
  type Object3D,
} from "three"

import {
  type Model3mf,
  type Model3mfPart,
  type ModelTransform,
} from "@/features/smith/model-3mf"
import type { Model3mfReply } from "@/features/smith/model-3mf-worker"
import {
  materialFileOf,
  MODEL_PART_BASE,
  modelPartUrl,
} from "@/features/smith/model-parts"
import type { ModelFormat } from "@/lib/smith/api"

export type ModelSource = {
  format: ModelFormat
  url: string
  folder: string
  rawUrl: (path: string) => string
}

const PLAIN_COLOR = "#9aa1ad"
const MAX_3MF_DEPTH = 16
const POINT_SIZE_PX = 2

type LoadContext = {
  source: ModelSource
  manager: LoadingManager
  signal: AbortSignal
}

type ParseModel = (
  data: ArrayBuffer,
  context: LoadContext
) => Object3D | Promise<Object3D>

const PARSERS: Record<ModelFormat, ParseModel> = {
  gltf: parseGltf,
  stl: async (data) => {
    const { STLLoader } = await import("three/addons/loaders/STLLoader.js")
    return zUp(plainMesh(new STLLoader().parse(data)))
  },
  ply: async (data) => {
    const { PLYLoader } = await import("three/addons/loaders/PLYLoader.js")
    const geometry = new PLYLoader().parse(data)
    return zUp(geometry.index ? plainMesh(geometry) : pointCloud(geometry))
  },
  "3mf": async (data, { signal }) =>
    zUp(object3mf(await read3mfInWorker(data, signal))),
  fbx: async (data, { manager }) => {
    const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js")
    return new FBXLoader(manager).parse(data, MODEL_PART_BASE)
  },
  obj: parseObj,
}

export async function loadModel(
  source: ModelSource,
  signal: AbortSignal,
  onPartsLoaded: () => void
) {
  const manager = new LoadingManager(onPartsLoaded)
  manager.setURLModifier((url) =>
    modelPartUrl(url, source.folder, source.rawUrl)
  )
  const data = await fetchBytes(source.url, signal)
  return await PARSERS[source.format](data, { source, manager, signal })
}

async function fetchBytes(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`The server answered ${response.status}`)
  return await response.arrayBuffer()
}

async function parseGltf(data: ArrayBuffer, { manager }: LoadContext) {
  const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] =
    await Promise.all([
      import("three/addons/loaders/GLTFLoader.js"),
      import("three/addons/loaders/DRACOLoader.js"),
      import("three/addons/libs/meshopt_decoder.module.js"),
    ])
  const draco = new DRACOLoader()
  try {
    const gltf = await new GLTFLoader(manager)
      .setDRACOLoader(draco)
      .setMeshoptDecoder(MeshoptDecoder)
      .parseAsync(data, MODEL_PART_BASE)
    return gltf.scene
  } finally {
    draco.dispose()
  }
}

async function parseObj(
  data: ArrayBuffer,
  { source, manager, signal }: LoadContext
) {
  const [{ OBJLoader }, { MTLLoader }] = await Promise.all([
    import("three/addons/loaders/OBJLoader.js"),
    import("three/addons/loaders/MTLLoader.js"),
  ])
  const text = new TextDecoder().decode(data)
  const loader = new OBJLoader(manager)
  const materialFile = materialFileOf(text)
  const materials = materialFile
    ? await fetchBytes(
        modelPartUrl(
          `${MODEL_PART_BASE}${encodeURIComponent(materialFile)}`,
          source.folder,
          source.rawUrl
        ),
        signal
      ).catch(() => undefined)
    : undefined
  signal.throwIfAborted()
  if (materials) {
    const folder = materialFile?.replace(/[^/\\]*$/, "") ?? ""
    const creator = new MTLLoader(manager).parse(
      new TextDecoder().decode(materials),
      `${MODEL_PART_BASE}${folder}`
    )
    creator.preload()
    loader.setMaterials(creator)
  }
  const object = loader.parse(text)
  if (!materials)
    object.traverse((child) => {
      if (child instanceof Mesh) child.material = plainMaterial(child.geometry)
    })
  return object
}

function read3mfInWorker(data: ArrayBuffer, signal: AbortSignal) {
  const worker = new Worker(new URL("./model-3mf-worker.ts", import.meta.url), {
    type: "module",
  })
  return new Promise<Model3mf>((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason as Error))
    worker.addEventListener("error", () =>
      reject(new Error("The 3mf reader stopped"))
    )
    worker.addEventListener("message", (event: MessageEvent<Model3mfReply>) => {
      if ("model" in event.data) resolve(event.data.model)
      else reject(new Error(event.data.error))
    })
    worker.postMessage(data, [data])
  }).finally(() => worker.terminate())
}

function object3mf({ objects, items }: Model3mf) {
  const geometries = new Map<string, BufferGeometry>()
  const geometryOf = (key: string) => {
    const known = geometries.get(key)
    const mesh = objects.get(key)?.mesh
    if (known || !mesh) return known
    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3))
    geometry.setIndex(new BufferAttribute(mesh.indices, 1))
    geometries.set(key, geometry)
    return geometry
  }
  const groupOf = (parts: Array<Model3mfPart>, depth: number) => {
    const group = new Group()
    if (depth > MAX_3MF_DEPTH) return group
    for (const { objectKey, transform } of parts) {
      const object = objects.get(objectKey)
      if (!object) continue
      const child = groupOf(object.parts, depth + 1)
      const geometry = geometryOf(objectKey)
      if (geometry) child.add(new Mesh(geometry, flatMaterial(object.color)))
      if (transform) child.applyMatrix4(matrix3mf(transform))
      group.add(child)
    }
    return group
  }
  return groupOf(items, 0)
}

function matrix3mf(transform: ModelTransform) {
  return new Matrix4().fromArray(
    [0, 1, 2, 3].flatMap((row) => [
      ...transform.slice(row * 3, row * 3 + 3),
      row === 3 ? 1 : 0,
    ])
  )
}

function flatMaterial(color = PLAIN_COLOR) {
  return new MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: 0.65,
    metalness: 0,
  })
}

function plainMaterial(geometry: BufferGeometry) {
  const hasColors = geometry.hasAttribute("color")
  return new MeshStandardMaterial({
    color: hasColors ? "#ffffff" : PLAIN_COLOR,
    vertexColors: hasColors,
    roughness: 0.65,
    metalness: 0,
  })
}

function plainMesh(geometry: BufferGeometry) {
  if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals()
  return new Mesh(geometry, plainMaterial(geometry))
}

function pointCloud(geometry: BufferGeometry) {
  const hasColors = geometry.hasAttribute("color")
  return new Points(
    geometry,
    new PointsMaterial({
      color: hasColors ? "#ffffff" : PLAIN_COLOR,
      vertexColors: hasColors,
      size: POINT_SIZE_PX,
      sizeAttenuation: false,
    })
  )
}

function zUp(object: Object3D) {
  const group = new Group()
  group.rotation.x = -Math.PI / 2
  group.add(object)
  return group
}
