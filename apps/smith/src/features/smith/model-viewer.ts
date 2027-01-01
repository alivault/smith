import {
  Box3,
  DirectionalLight,
  HemisphereLight,
  Material,
  Mesh,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Points,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js"

const FIELD_OF_VIEW = 35
const FIT_MARGIN = 1.1
const MAX_PIXEL_RATIO = 2
const START_DIRECTION = new Vector3(0.8, 0.5, 1).normalize()

export type ModelViewer = ReturnType<typeof createModelViewer>

export function createModelViewer(
  container: HTMLElement,
  onContextLost: () => void
) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO))
  renderer.toneMapping = NeutralToneMapping
  const canvas = renderer.domElement
  canvas.className = "block size-full cursor-grab active:cursor-grabbing"
  container.append(canvas)

  const scene = new Scene()
  const pmrem = new PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const environment = pmrem.fromScene(room, 0.04)
  room.dispose()
  pmrem.dispose()
  scene.environment = environment.texture
  scene.environmentIntensity = 0.55
  const camera = new PerspectiveCamera(FIELD_OF_VIEW)
  const light = new DirectionalLight("#ffffff", 1.3)
  light.position.set(0.6, 1, 0.8)
  camera.add(light)
  scene.add(camera, new HemisphereLight("#ffffff", "#8d93a0", 0.35))

  const controls = new OrbitControls(camera, canvas)
  let model: Object3D | undefined
  let bounds = new Box3()
  let wasMoved = false
  let frame = 0

  const draw = () => {
    frame ||= window.requestAnimationFrame(() => {
      frame = 0
      if (canvas.clientWidth > 0) renderer.render(scene, camera)
    })
  }

  const resetView = () => {
    wasMoved = false
    const center = bounds.getCenter(new Vector3())
    const radius = bounds.getSize(new Vector3()).length() / 2 || 1
    const distance =
      fitDistance(bounds, center, START_DIRECTION, camera.aspect) * FIT_MARGIN
    camera.near = radius / 200
    camera.far = distance + radius * 40
    camera.position.copy(START_DIRECTION).multiplyScalar(distance).add(center)
    camera.updateProjectionMatrix()
    controls.target.copy(center)
    controls.minDistance = radius / 50
    controls.maxDistance = distance + radius * 20
    controls.update()
    draw()
  }

  const resize = () => {
    const { clientWidth, clientHeight } = container
    if (clientWidth === 0 || clientHeight === 0) return
    renderer.setSize(clientWidth, clientHeight, false)
    camera.aspect = clientWidth / clientHeight
    camera.updateProjectionMatrix()
    if (wasMoved) draw()
    else resetView()
  }

  const show = (next: Object3D) => {
    next.updateMatrixWorld(true)
    const box = new Box3().setFromObject(next)
    if (box.isEmpty()) {
      disposeObject(next)
      return false
    }
    if (model) {
      scene.remove(model)
      disposeObject(model)
    }
    model = next
    bounds = box
    scene.add(next)
    if (wasMoved) draw()
    else resetView()
    return true
  }

  const onStart = () => {
    wasMoved = true
  }
  const onLost = (event: Event) => {
    event.preventDefault()
    onContextLost()
  }
  controls.addEventListener("change", draw)
  controls.addEventListener("start", onStart)
  canvas.addEventListener("webglcontextlost", onLost)
  const observer = new ResizeObserver(resize)
  observer.observe(container)
  resize()

  return {
    show,
    draw,
    resetView,
    dispose() {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.removeEventListener("webglcontextlost", onLost)
      controls.dispose()
      if (model) disposeObject(model)
      environment.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}

function fitDistance(
  bounds: Box3,
  center: Vector3,
  direction: Vector3,
  aspect: number
) {
  const right = new Vector3(0, 1, 0).cross(direction).normalize()
  const up = new Vector3().crossVectors(direction, right)
  const tangent = Math.tan((FIELD_OF_VIEW * Math.PI) / 360)
  let distance = 0
  for (const x of [bounds.min.x, bounds.max.x])
    for (const y of [bounds.min.y, bounds.max.y])
      for (const z of [bounds.min.z, bounds.max.z]) {
        const corner = new Vector3(x, y, z).sub(center)
        distance = Math.max(
          distance,
          corner.dot(direction) +
            Math.max(
              Math.abs(corner.dot(up)) / tangent,
              Math.abs(corner.dot(right)) / (tangent * aspect)
            )
        )
      }
  return distance || 1
}

export function disposeObject(object: Object3D) {
  object.traverse((child) => {
    if (!(child instanceof Mesh || child instanceof Points)) return
    child.geometry.dispose()
    const materials: Array<Material> = [child.material].flat()
    for (const material of materials) {
      for (const value of Object.values(material))
        if (value instanceof Texture) value.dispose()
      material.dispose()
    }
  })
}
