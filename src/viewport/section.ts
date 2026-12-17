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

const AXIS_INDEX: Record<SectionAxis, number> = { x: 0, y: 1, z: 2 }

/**
 * Default offset for a section along `axis`: the middle of the union of the
 * given world-space boxes. Cutting through the center of the scene is what
 * keeps a freshly enabled section useful — with offset 0 and the default
 * "keep coord <= offset" the whole model would vanish above the workplane.
 * Empty (or all-non-finite) input yields 0.
 */
export function sectionCenter(
  boxes: { min: [number, number, number]; max: [number, number, number] }[],
  axis: SectionAxis,
): number {
  if (boxes.length === 0) return 0
  const i = AXIS_INDEX[axis]
  let lo = Infinity
  let hi = -Infinity
  for (const b of boxes) {
    const a = b.min[i]
    const c = b.max[i]
    if (Number.isFinite(a)) lo = Math.min(lo, a)
    if (Number.isFinite(c)) hi = Math.max(hi, c)
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return 0
  return (lo + hi) / 2
}

export type SectionApply = (planes: PlaneSpec[]) => void

/**
 * Where the cut plane should sit for an axis: the center of the scene content
 * along `axis`, in mm. Called (with the axis about to take effect) when the
 * section is enabled or the axis changes, so the default offset is never the
 * model-vanishing 0.
 */
export type SectionRecenter = (axis: SectionAxis) => number

export interface SectionOptions {
  recenter?: SectionRecenter
}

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
 *
 * `options.recenter` (optional) resets the offset to the center of the scene
 * along the axis when the section is ENABLED or when the AXIS CHANGES —
 * otherwise a fresh section keeps everything at or below the workplane and the
 * whole model disappears. User edits of the offset are never touched.
 */
export function createSection(apply: SectionApply, options: SectionOptions = {}): SectionController {
  let state: SectionState = { enabled: false, axis: 'z', offset: 0, flip: false }

  const set = (patch: Partial<SectionState>): void => {
    const next = { ...state, ...patch }
    const same =
      next.enabled === state.enabled &&
      next.axis === state.axis &&
      next.offset === state.offset &&
      next.flip === state.flip
    if (same) return
    // Only on enable (false -> true) or on a real axis change, and never when
    // the caller passed an explicit offset in the same patch.
    const justEnabled = next.enabled && !state.enabled
    const axisChanged = next.axis !== state.axis
    if (next.enabled && options.recenter && patch.offset === undefined && (justEnabled || axisChanged)) {
      next.offset = options.recenter(next.axis)
    }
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