import type { ShapeDef, ParamValue } from '../../model/types'
import { clamp, num } from './_helpers'
import { fitToSize, applyMirror } from '../kernel'
import {
  buildThreadMesh,
  internalMinorRadius,
  ISO_COARSE,
  ISO_SIZES,
  isoSizeName,
} from '../threadProfile'

// Threaded Hole: a host block with a true internal ISO metric thread.
// Geometry is host.subtract(rod): the external threaded rod solid from
// geometry/threadProfile.ts IS the internal-thread surface mate — subtracting
// it leaves the bolt's root grooves as inward-protruding helical ridges in the
// hole wall (true nut geometry, no new math).
//
// Sizing: the hole's nominal diameter and pitch come from the `size` param
// (default M5), the host block is the node's size[0] x size[1] x size[2] as
// before, and the hole runs through the full Z size.
//
// PRINT FIT: the cutter is NOT the bolt's own shape. A hole cut at exactly the
// bolt's dimensions has zero clearance and a real bolt will not go in, so the
// cutter rod is built at major diameter d + 2*clearance (same pitch) and its
// root is floored at the ISO internal minor radius D1/2 + clearance — internal
// threads have a shallower root than the bolt they mate with.
export const def: ShapeDef = {
  kind: 'threadedHole',
  label: 'Threaded Hole',
  category: 'extra',
  defaultSize: [20, 20, 10],
  defaultColor: '#9aa4ae',
  params: [
    { key: 'size', label: 'Size', type: 'select', default: 'M5', options: ISO_SIZES },
    { key: 'clearance', label: 'Clearance', type: 'number', default: 0.2, min: 0, max: 1, step: 0.05 },
    { key: 'leftHand', label: 'Left-hand', type: 'boolean', default: false },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const w0 = Math.max(1, size[0])
    const dp0 = Math.max(1, size[1])
    const h = Math.max(1, size[2])
    // Old documents carry no `size` param: evaluate.ts fills it with the
    // default, and a direct build without it uses the default too.
    const spec = ISO_COARSE[isoSizeName(params?.size) ?? 'M5']
    const holeD = spec.d
    const pitch = spec.pitch
    const clearance = clamp(num(params, 'clearance', 0.2), 0, 1)
    const leftHand = Boolean(params?.leftHand ?? false)

    // A block narrower than the hole plus a 1 mm wall would be cut in two
    // (empty result), so clamp it up: an M8 hole needs at least a 10 mm block.
    // The clamp is kept in the FINISHED geometry — fitToSize would scale the
    // 1 mm wall back down to 1 * size/clamped mm — so when it fires we leave
    // the XY size alone and only honour Z (which the block already has).
    const need = holeD + 2
    const clamped = Math.min(w0, dp0) < need
    const w = clamped ? Math.max(w0, need) : w0
    const dp = clamped ? Math.max(dp0, need) : dp0

    // Host block, local space: xy centered, z from 0 to h.
    const host = wasm.Manifold.cube([w, dp, h], true).translate([0, 0, h / 2])
    // Rod cutter: longer than the block, shifted down so it pokes out both
    // faces; oversized by the clearance so the printed bolt actually fits.
    const margin = 2 * pitch
    const mesh = buildThreadMesh(holeD + 2 * clearance, pitch, h + 2 * margin, {
      leftHand,
      minRadius: internalMinorRadius(holeD, pitch) + clearance,
    })
    const rod = wasm.Manifold.ofMesh(new wasm.Mesh(mesh)).translate([0, 0, -margin])
    const m = host.subtract(rod)
    rod.delete()
    host.delete()
    // The rod is strictly inside the block in XY, so the block's bbox survives
    // the subtraction untouched; fitToSize is then an identity except for the
    // clamped case, where re-fitting would squash the wall back down.
    return applyMirror(clamped ? m : fitToSize(m, [w, dp, h]), params)
  },
}