import {
  Box3, Color, DirectionalLight, DoubleSide, Group, type Material, Mesh, MeshStandardMaterial, NeutralToneMapping, type Object3D, PerspectiveCamera,
  PMREMGenerator, Points, PointsMaterial, Scene, type Texture, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { LEAST_ZOOM, MOST_ZOOM, type PictureSize, type View3d } from '../../shared/view3d'
import { CLAY, NotReadable, readModel, type Source3d } from './read3d'

/**
 * Draws 3D models. Like `read3d.ts` it uses the 3D library, which is large, so both are only loaded when a model is to be shown.
 * Everything here is in the size of the model: it is moved and scaled so that a ball with a radius of 1 just holds it.
 */

/** Behind every model, also in saved views. Neither light nor dark models vanish in it. */
const BACKGROUND = 0x3a3a3d
/** How much the camera sees from top to bottom, in degrees. Little, so that a model is not distorted. */
const ANGLE = 30
/** At the poles the camera would not know what is up. */
const STEEPEST = 89.9

const withinZoom = (zoom: number) => Math.max(LEAST_ZOOM, Math.min(MOST_ZOOM, zoom))
const radians = (degrees: number) => (degrees * Math.PI) / 180
const degrees = (radians: number) => (radians * 180) / Math.PI

/**
 * The graphics card failed, or the process of Chromium that uses it. It comes back by itself. Whatever fails once a model was read
 * is taken for this, because the model is not to blame any more.
 */
export class CardFailed extends Error {}

/** A model on a canvas. Whoever opens one closes it, because a page can only have a few. */
export class Stage {
  readonly faces: number
  /** Whether something that belongs to the model is not in its files. It is then shown without. */
  readonly isIncomplete: boolean
  readonly #renderer: WebGLRenderer
  readonly #scene = new Scene()
  readonly #camera = new PerspectiveCamera(ANGLE)
  readonly #model: Object3D
  #light?: Texture
  /** What each part is made of, to put it back. */
  readonly #colours = new Map<Mesh | Points, Material | Material[]>()
  readonly #clay: Material[]
  readonly #canvas: HTMLCanvasElement | OffscreenCanvas
  #hasColours = true

  static async open(canvas: HTMLCanvasElement | OffscreenCanvas, source: Source3d): Promise<Stage> {
    const { model, isIncomplete } = await readInMiddle(source)
    try {
      return new Stage(canvas, model, isIncomplete)
    } catch (error) {
      dispose(model)
      throw new CardFailed('There is no canvas for a model', { cause: error })
    }
  }

  private constructor(canvas: HTMLCanvasElement | OffscreenCanvas, model: Object3D, isIncomplete: boolean) {
    this.isIncomplete = isIncomplete
    this.#canvas = canvas
    this.#model = model
    this.#scene.add(model)
    this.#scene.background = new Color(BACKGROUND)
    this.#scene.environmentIntensity = 0.55
    // It goes along with the camera, from above its left shoulder, so that every side has light and shade.
    const lamp = new DirectionalLight(0xffffff, 1.4)
    lamp.position.set(-1.5, 2, 1)
    lamp.target.position.set(0, 0, -4)
    this.#camera.add(lamp, lamp.target)
    this.#scene.add(this.#camera)
    this.faces = facesOf(model)
    const [smooth, flat] = [false, true].map((flatShading) => new MeshStandardMaterial({ color: CLAY, roughness: 0.75, side: DoubleSide, flatShading }))
    const dots = new PointsMaterial({ color: CLAY, size: 2, sizeAttenuation: false })
    this.#clay = [smooth!, flat!, dots]
    model.traverse((part) => {
      // Every model is shown in the same light.
      if ('isLight' in part) part.visible = false
      if (part instanceof Mesh || part instanceof Points) this.#colours.set(part, part.material as Material | Material[])
    })
    this.#renderer = new WebGLRenderer({ canvas, antialias: true })
    this.#renderer.toneMapping = NeutralToneMapping
    this.#lightUp()
    canvas.addEventListener('webglcontextrestored', this.#drawAgain)
  }

  /** What the model is lit with is a picture of a room, drawn on the graphics card. */
  #lightUp(): void {
    const lights = new PMREMGenerator(this.#renderer)
    const room = new RoomEnvironment()
    this.#light?.dispose()
    this.#light = lights.fromScene(room, 0.04).texture
    this.#scene.environment = this.#light
    room.dispose()
    lights.dispose()
  }

  /** For when the graphics card is back after it failed. The library loads the model again, but not what was drawn on the card. */
  readonly #drawAgain = (): void => {
    this.#lightUp()
    this.#draw()
  }

  /** In pixels of the picture. The canvas gets this size, whatever it has on the page. */
  resize({ width, height }: PictureSize): void {
    this.#renderer.setSize(width, height, false)
    this.#camera.aspect = width / height
  }

  /** Draws the model from there. */
  show(view: View3d): void {
    const camera = this.#camera
    const [turn, tilt] = [radians(view.turn), radians(Math.max(-STEEPEST, Math.min(STEEPEST, view.tilt)))]
    const centre = new Vector3(...view.centre)
    // As far away as it has to be to see all of the model from any side. It never comes closer, or it would end up inside.
    const half = radians(ANGLE / 2)
    const distance = 1 / Math.sin(Math.min(half, Math.atan(Math.tan(half) * camera.aspect)))
    camera.position.set(Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)).multiplyScalar(distance).add(centre)
    camera.lookAt(centre)
    camera.zoom = view.zoom
    this.#wear(view.colours)
    this.#draw()
  }

  #draw(): void {
    const camera = this.#camera
    // As close around the model as possible, or parts that nearly touch would flicker.
    const away = camera.position.length()
    camera.near = Math.max(away - 1.01, 0.01)
    camera.far = away + 1.01
    camera.updateProjectionMatrix()
    this.#renderer.render(this.#scene, camera)
  }

  #wear(colours: boolean): void {
    if (colours === this.#hasColours) return
    this.#hasColours = colours
    const [smooth, flat, dots] = this.#clay
    for (const [part, own] of this.#colours) {
      part.material = colours ? own : part instanceof Points ? dots! : part.geometry.attributes.normal ? smooth! : flat!
    }
  }

  /** Lets the user turn, move and zoom with the mouse from now on, and tells of every change. Closing the stage ends it. */
  control(element: HTMLElement, changed: () => void): Controls {
    const camera = this.#camera
    const controls = new OrbitControls(camera, element)
    // It would move the camera. Here the picture gets larger, as with the lens of a camera.
    controls.enableZoom = false
    controls.enableDamping = false
    const drawn = () => {
      // What is under the mouse goes along with it, and large models turn slowly enough to look at a detail.
      controls.panSpeed = 1 / camera.zoom
      controls.rotateSpeed = 1 / Math.sqrt(camera.zoom)
      this.#draw()
      changed()
    }
    controls.addEventListener('change', drawn)
    element.addEventListener('wheel', (event) => {
      event.preventDefault()
      // Two fingers that are spread on a trackpad arrive as small steps with Ctrl.
      camera.zoom = withinZoom(camera.zoom * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002)))
      drawn()
    }, { passive: false })
    this.#stopControls = () => controls.dispose()
    return {
      view: () => {
        const from = camera.position.clone().sub(controls.target).normalize()
        return {
          turn: (degrees(Math.atan2(from.x, from.z)) + 360) % 360, tilt: degrees(Math.asin(from.y)), zoom: camera.zoom,
          centre: controls.target.toArray(), colours: this.#hasColours,
        }
      },
      go: (view) => {
        controls.target.set(...view.centre)
        this.show({ ...view, zoom: withinZoom(view.zoom) })
        controls.update()
        drawn()
      },
    }
  }
  #stopControls = (): void => {}

  close(): void {
    this.#stopControls()
    this.#canvas.removeEventListener('webglcontextrestored', this.#drawAgain)
    this.#wear(true)
    dispose(this.#model)
    for (const material of this.#clay) material.dispose()
    this.#light?.dispose()
    this.#renderer.dispose()
    // The page would otherwise keep it until it has too many.
    this.#renderer.forceContextLoss()
  }
}

export interface Controls {
  /** Where the user is looking from now. */
  view(): View3d
  go(view: View3d): void
}

/** How often a model is drawn if the graphics card fails, and how long the card gets to come back. */
const MOST_TRIES = 3
const REST_MS = 500

/** A model as it is drawn, with one picture for each side that was asked for. */
interface Drawn3d { pictures: Blob[]; faces: number; isIncomplete: boolean }

/** What a model looks like from each of these sides, as files of this type. */
export async function drawModel(source: Source3d, views: View3d[], size: PictureSize, type: 'image/png' | 'image/webp'): Promise<Drawn3d> {
  for (let tries = 1; ; tries++) {
    try {
      return await drawOnce(source, views, size, type)
    } catch (error) {
      if (!(error instanceof CardFailed) || tries === MOST_TRIES) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, REST_MS))
  }
}

async function drawOnce(source: Source3d, views: View3d[], size: PictureSize, type: string): Promise<Drawn3d> {
  const canvas = new OffscreenCanvas(size.width, size.height)
  const stage = await Stage.open(canvas, source)
  try {
    stage.resize(size)
    const pictures: Blob[] = []
    for (const view of views) {
      stage.show(view)
      const picture = await canvas.convertToBlob({ type, quality: 0.85 })
      if (!await isDrawn(picture)) throw new Error('The picture is empty')
      pictures.push(picture)
    }
    return { pictures, faces: stage.faces, isIncomplete: stage.isIncomplete }
  } catch (error) {
    throw new CardFailed('A model was not drawn', { cause: error })
  } finally {
    stage.close()
  }
}

/** If the graphics card fails at the wrong moment, the picture is empty and there is no error. The background would fill it. */
async function isDrawn(picture: Blob): Promise<boolean> {
  const corner = await createImageBitmap(picture, 0, 0, 1, 1)
  const context = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!
  context.drawImage(corner, 0, 0)
  corner.close()
  return context.getImageData(0, 0, 1, 1).data[3] === 255
}

/** Rejects if a model is damaged. One that may be fine, but needs something this app does not have, is not. */
export async function tryModel(source: Source3d): Promise<void> {
  try {
    dispose((await readInMiddle(source)).model)
  } catch (error) {
    if (!(error instanceof NotReadable)) throw error
  }
}

/** Reads a model. It has its middle at the origin and a radius of 1. */
async function readInMiddle(source: Source3d): Promise<{ model: Object3D; isIncomplete: boolean }> {
  const { model, isIncomplete } = await readModel(source)
  try {
    return { model: inMiddle(model), isIncomplete }
  } catch (error) {
    dispose(model)
    throw error
  }
}

function inMiddle(model: Object3D): Group {
  model.updateWorldMatrix(true, true)
  const box = new Box3().setFromObject(model)
  const radius = box.getSize(new Vector3()).length() / 2
  if (!(radius > 0 && Number.isFinite(radius))) throw new Error('There is nothing to see in this model')
  const group = new Group().add(model)
  group.scale.setScalar(1 / radius)
  group.position.copy(box.getCenter(new Vector3())).multiplyScalar(-1 / radius)
  return group
}

function facesOf(model: Object3D): number {
  let faces = 0
  model.traverse((part) => {
    if (!(part instanceof Mesh)) return
    const { index, attributes, drawRange } = part.geometry
    const corners = Math.min(index?.count ?? attributes.position?.count ?? 0, drawRange.count)
    faces += Math.floor(corners / 3) * ('isInstancedMesh' in part ? (part as unknown as { count: number }).count : 1)
  })
  return faces
}

/** Gives back the memory of the graphics card, which nothing else does. */
function dispose(model: Object3D): void {
  model.traverse((part) => {
    if (!('geometry' in part && 'material' in part)) return
    ;(part.geometry as { dispose(): void }).dispose()
    for (const material of [part.material].flat() as Material[]) {
      for (const value of Object.values(material) as (Texture | null)[]) {
        if (!value?.isTexture) continue
        value.dispose()
        if (value.image instanceof ImageBitmap) value.image.close()
      }
      material.dispose()
    }
  })
}

