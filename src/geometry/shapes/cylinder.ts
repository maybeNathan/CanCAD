import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int } from './_helpers'
import { roundedPrism, FILLET_PARAMS, readFilletParams } from '../fillet'

export const def: ShapeDef = {
  kind: 'cylinder',
  label: 'Cylinder',
  category: 'basic',
  defaultSize: [20, 20, 20],
  defaultColor: '#f2a33a',
  params: [
    { key: 'sides', label: 'Sides', type: 'int', default: 32, min: 3, max: 128 },
    // filletTop replaces old 'bevel' — reading bevel as fallback for backward compat.
    ...FILLET_PARAMS,
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold, CrossSection } = wasm
    const sides = int(params, 'sides', 32, 3)
    const [w, d, h] = size
    const r = Math.max(w, d) / 2
    let { top, bottom, style } = readFilletParams(params)
    // Legacy docs: `bevel` (removed from the UI) = chamfer of both rims, unless EDGES params are set.
    const bevel = num(params, 'bevel', 0)
    if (bevel > 0 && top <= 0 && bottom <= 0) {
      top = bottom = bevel
      style = 'chamfer'
    }

    if (top <= 0 && bottom <= 0) {
      return applyMirror(fitToSize(Manifold.cylinder(h, r, r, sides), size), params)
    }

    // Filleted path: build circle CrossSection, then roundedPrism.
    const pts: [number, number][] = []
    for (let i = 0; i < sides; i++) {
      const a = (2 * Math.PI * i) / sides
      pts.push([r * Math.cos(a), r * Math.sin(a)])
    }
    const cs = new CrossSection([pts], 'EvenOdd')

    const m = roundedPrism(wasm, cs, h, { top, bottom, style })
    cs.delete() // roundedPrism does not consume its profile
    return applyMirror(fitToSize(m, size), params)
  },
}
