// Section view (clip plane) — pure state + plane math, no three.js imports.
//
// A single world-space clip plane controlled by (axis, offset, flip):
// everything on the clipped side of the plane is not rendered. The renderer's
// global `clippingPlanes` list consumes the plain {normal, constant} objects
// this module produces (THREE.Plane accepts them structurally).
//
// Convention: with flip=false the half where `coordinate <= offset` along the
// axis is KEPT; flip=true keeps the other half. A point exactly on the plane
// (distance 0) is kept.

export type SectionAxis = 'x' | 'y' | 'z'

export interface SectionState {
  enabled: boolean
  axis: SectionAxis
  offset: number // mm, world coordinate along the axis
  flip: boolean
}

export interface PlaneSpec {
  normal: [number, number, number]
  constant: number
}

const AXIS: Record<SectionAxis, [number, number, number]> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
}

/**
 * Plane for a section state. Distance convention (as THREE.Plane):
 * d(p) = normal . p + constant; fragments with d < 0 are clipped.
 * flip=false: normal = -axis, constant = offset  -> keeps coord <= offset.
 * flip=true:  normal = +axis, constant = -offset -> keeps coord >= offset.
 */
export function planeFromAxis(axis: SectionAxis, offset: number, flip: boolean): PlaneSpec {
  const a = AXIS[axis]
  const s = flip ? 1 : -1
  // `+ 0` normalizes -0 -> 0 so specs stay JSON-stable.
  return {
    normal: [s * a[0] + 0, s * a[1] + 0, s * a[2] + 0] as [number, number, number],
    constant: flip ? -offset : offset,
  }
}

/** Planes to hand to renderer.clippingPlanes (empty array = no clipping). */
export function sectionPlanes(state: SectionState): PlaneSpec[] {
  if (!state.enabled) return []
  return [planeFromAxis(state.axis, state.offset, state.flip)]
}

export type SectionApply = (planes: PlaneSpec[]) => void

export interface SectionController {
  state(): SectionState
  set(patch: Partial<SectionState>): void
  setEnabled(v: boolean): void
  setAxis(axis: SectionAxis): void
  setOffset(mm: number): void
  setFlip(v: boolean): void
}

/**
 * Tiny controller around a SectionState. `apply` is called with the plane list
 * whenever the state actually changes (identical states do not re-apply).
 * Kept three-free so the math is unit-testable in node; the viewport wiring
 * passes a closure that writes renderer.clippingPlanes.
 */
export function createSection(apply: SectionApply): SectionController {
  let state: SectionState = { enabled: false, axis: 'z', offset: 0, flip: false }

  const set = (patch: Partial<SectionState>): void => {
    const next = { ...state, ...patch }
    const same =
      next.enabled === state.enabled &&
      next.axis === state.axis &&
      next.offset === state.offset &&
      next.flip === state.flip
    if (same) return
    state = next
    apply(sectionPlanes(state))
  }

  return {
    state: () => ({ ...state }),
    set,
    setEnabled: (v) => set({ enabled: v }),
    setAxis: (axis) => set({ axis }),
    setOffset: (mm) => set({ offset: mm }),
    setFlip: (v) => set({ flip: v }),
  }
}