import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int, contour } from './_helpers'
import { roundedPrism, FILLET_PARAMS, readFilletParams } from '../fillet'

// Tube: hollow cylinder (outer minus inner cylinder).
export const def: ShapeDef = {
  kind: 'tube',
  label: 'Tube',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#8e8e9e',
  params: [
    { key: 'wallThickness', label: 'Wall Thickness', type: 'number', default: 2, min: 0.1, step: 0.5 },
    { key: 'sides', label: 'Sides', type: 'int', default: 32, min: 3, max: 128 },
    ...FILLET_PARAMS,
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const wall = num(params, 'wallThickness', 2)
    const sides = int(params, 'sides', 32, 3)
    const [w, d, h] = size
    const { top, bottom, style } = readFilletParams(params)
    const rOuter = Math.max(w, d) / 2
    const rInner = Math.max(0.001, rOuter - wall)

    if (top <= 0 && bottom <= 0) {
      // Fast path: no fillets.
      const outer = Manifold.cylinder(h, rOuter, rOuter, sides)
      const inner = Manifold.cylinder(h + 2, rInner, rInner, sides).translate([0, 0, -1])
      const m = outer.subtract(inner)
      inner.delete()
      return applyMirror(fitToSize(m, size), params)
    }

    // Filleted path: build annular CrossSection (outer circle minus inner circle).
    const outerPts: [number, number][] = []
    for (let i = 0; i < sides; i++) {
      const a = (2 * Math.PI * i) / sides
      outerPts.push([rOuter * Math.cos(a), rOuter * Math.sin(a)])
    }
    const innerPts: [number, number][] = []
    for (let i = 0; i < sides; i++) {
      const a = (2 * Math.PI * i) / sides
      innerPts.push([rInner * Math.cos(a), rInner * Math.sin(a)])
    }
    // Inner ring must be CW (opposite winding) for EvenOdd fill.
    innerPts.reverse()
    const cs = new wasm.CrossSection([outerPts, innerPts], 'EvenOdd')

    const m = roundedPrism(wasm, cs, h, { top, bottom, style })
    cs.delete() // roundedPrism does not consume its profile
    return applyMirror(fitToSize(m, size), params)
  },
}
