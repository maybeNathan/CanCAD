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
    const { top, bottom, style } = readFilletParams(params)

    // Build circular profile at final footprint, then fit (fitToSize ≈ identity).
    let cs: any
    if (top <= 0 && bottom <= 0) {
      // No fillets — use fast cylinder primitive (old bevel path).
      const bevel = num(params, 'bevel', 0)
      let m: any = Manifold.cylinder(h, r, r, sides)
      if (bevel > 0) {
        const b = Math.min(bevel, h / 2, r)
        const rimTop = Manifold.cylinder(b, r + b, r, sides).translate([0, 0, h - b])
        const rimBottom = Manifold.cylinder(b, r + b, r, sides).translate([0, 0, 0])
        m = m.subtract(rimTop).subtract(rimBottom)
        rimTop.delete()
        rimBottom.delete()
      }
      return applyMirror(fitToSize(m, size), params)
    }

    // Filleted path: build circle CrossSection, then roundedPrism.
    const circle = new wasm.CrossSection([[
      [r, 0], [r * Math.cos(2 * Math.PI * (sides - 1) / sides), r * Math.sin(2 * Math.PI * (sides - 1) / sides)],
    ] as [number, number][]], 'EvenOdd')
    // Actually build a proper circle via the cylinder's top face approach.
    // Simpler: just build the cylinder and extract the profile.
    // Even simpler: use the existing cylinder primitive for non-filleted,
    // and for filleted use a polygon approximation of the circle.
    const pts: [number, number][] = []
    for (let i = 0; i < sides; i++) {
      const a = (2 * Math.PI * i) / sides
      pts.push([r * Math.cos(a), r * Math.sin(a)])
    }
    cs = new CrossSection([pts], 'EvenOdd')

    const m = roundedPrism(wasm, cs, h, { top, bottom, style })
    cs.delete() // roundedPrism does not consume its profile
    return applyMirror(fitToSize(m, size), params)
  },
}
