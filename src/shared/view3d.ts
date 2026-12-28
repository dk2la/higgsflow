/** From where a 3D model is looked at, and how. What the user turns to in the large view, and what an Agent asks for. */
export interface View3d {
  /** Degrees around it: 0 shows its front, 90 its left side, 180 its back, 270 its right side. */
  turn: number
  /** Degrees above it: 0 is level with it, 90 straight from above, -90 from below. */
  tilt: number
  /** 1 shows all of it, 2 twice as large. */
  zoom: number
  /** What is in the middle of the picture: how far left, up and to the front from the middle of the model, as parts of its size. */
  centre: [x: number, y: number, z: number]
  /** `false` shows only its shape. */
  colours: boolean
}

/** How every model is shown at first, and on its Node: a little from the side and from above, so that its depth can be seen. */
export const FIRST_VIEW: View3d = { turn: 30, tilt: 15, zoom: 1, centre: [0, 0, 0], colours: true }

export const LEAST_ZOOM = 0.2
export const MOST_ZOOM = 20

/** In pixels. */
export interface PictureSize { width: number; height: number }
/** Of a saved view. What the user turns has the same shape, so that they save what they see. */
export const VIEW_SIZE: PictureSize = { width: 1920, height: 1080 }
