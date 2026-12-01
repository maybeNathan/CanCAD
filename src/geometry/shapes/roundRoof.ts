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
    // Semicircle in XZ: circle of radius r centered at (0, r) so its bottom
    // touches z=0 and the flat side is horizontal at z=0.
    const cs = CrossSection.circle(r, sides).translate(0, r)
    const m = cs.extrude(d)
    return applyMirror(fitToSize(m, size), params)
  },
}
