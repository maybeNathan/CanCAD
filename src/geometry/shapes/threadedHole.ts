import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { buildThreadMesh, pitchForDiameter } from '../threadProfile'

// Threaded Hole: a host block with a true internal ISO metric thread.
// Geometry is host.subtract(rod): the external threaded rod solid from
// geometry/threadProfile.ts IS the internal-thread surface mate — subtracting
// it leaves the bolt's root grooves as inward-protruding helical ridges in
// the hole wall (true nut geometry, no new math).
//
// Sizing follows the thread shape's convention: the hole major diameter comes
// from the node's smaller XY size (half of it, pitch snapped to the nearest
// ISO 261 coarse size), the hole runs through the full Z size, so the block
// keeps real ISO proportions at any node size and the generic bbox invariants
// in shapes.test hold. The rod is extended past both faces so the hole is
// open top-to-bottom.
export const def: ShapeDef = {
  kind: 'threadedHole',
  label: 'Threaded Hole',
  category: 'extra',
  defaultSize: [20, 20, 10],
  defaultColor: '#9aa4ae',
  params: [
    { key: 'leftHand', label: 'Left-hand', type: 'boolean', default: false },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const w = Math.max(1, size[0])
    const dp = Math.max(1, size[1])
    const h = Math.max(1, size[2])
    const holeD = Math.max(1, Math.min(w, dp) / 2)
    const pitch = pitchForDiameter(holeD)
    const leftHand = Boolean(params?.leftHand ?? false)
    // Host block, local space: xy centered, z from 0 to h.
    const host = wasm.Manifold.cube([w, dp, h], true).translate([0, 0, h / 2])
    // Rod cutter: longer than the block, shifted down so it pokes out both faces.
    const margin = 2 * pitch
    const mesh = buildThreadMesh(holeD, pitch, h + 2 * margin, { leftHand })
    const rod = wasm.Manifold.ofMesh(new wasm.Mesh(mesh)).translate([0, 0, -margin])
    const m = host.subtract(rod)
    return applyMirror(fitToSize(m, size), params)
  },
}