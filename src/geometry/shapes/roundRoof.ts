import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { int } from './_helpers'

// roundRoof: half-cylinder lying along Y (semicircle profile in XZ, flat side
// down at z=0), extruded along Y.
export const def: ShapeDef = {
  kind: 'roundRoof',
  label: 'Round Roof',
  category: 'extra',
  defaultSize: [20, 20, 10],
  defaultColor: '#c85a3a',
  params: [
    { key: 'sides', label: 'Sides', type: 'int', default: 32, min: 3, max: 128 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold, CrossSection } = wasm
    const sides = int(params, 'sides', 32, 3)
    const [w, d, h] = size
    const r = w / 2
    // Semicircle (upper half of a circle) in the profile plane, extruded, then rotated +90° about X
    // so the profile's up becomes Z and the extrusion runs along Y: flat side down at z=0.
    const circle = CrossSection.circle(r, sides * 2)
    const upper = CrossSection.square([2 * r + 2, r + 1]).translate([-(r + 1), 0])
    const cs = circle.intersect(upper)
    circle.delete()
    upper.delete()
    const ext = cs.extrude(d)
    cs.delete()
    const m = ext.rotate([90, 0, 0])
    ext.delete()
    return applyMirror(fitToSize(m, size), params)
  },
}
