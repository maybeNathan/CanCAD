import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { int, num, contour, type Point2 } from './_helpers'

// gear: spur gear prism.  Build a 2D outline with trapezoidal teeth between
// root and tip radii, CrossSection, extrude along Z, subtract bore cylinder.
export const def: ShapeDef = {
  kind: 'gear',
  label: 'Gear',
  category: 'extra',
  defaultSize: [30, 30, 6],
  defaultColor: '#7a8a99',
  params: [
    { key: 'teeth', label: 'Teeth', type: 'int', default: 16, min: 6, max: 80 },
    { key: 'toothDepth', label: 'Tooth Depth', type: 'number', default: 0.18, min: 0.01, max: 0.5, step: 0.01 },
    { key: 'bore', label: 'Bore', type: 'number', default: 0, min: 0, max: 1, step: 0.01 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold, CrossSection } = wasm
    const teeth = int(params, 'teeth', 16, 6)
    const toothDepth = num(params, 'toothDepth', 0.18)
    const bore = num(params, 'bore', 0)
    const [w, d, h] = size
    const rootR = w / 2
    const tipR = rootR * (1 + toothDepth)
    const toothAngle = (2 * Math.PI) / teeth
    const halfTooth = toothAngle / 4 // half-width at root (simplified trapezoid)

    const teethPts: Point2[] = []
    for (let i = 0; i < teeth; i++) {
      const a = i * toothAngle
      // Trapezoid tooth: narrow at tip, wider at root
      const tipHalf = toothAngle / 8
      const a0 = a - halfTooth  // root left
      const a1 = a - tipHalf   // tip left
      const a2 = a + tipHalf   // tip right
      const a3 = a + halfTooth // root right
      teethPts.push([rootR * Math.cos(a0), rootR * Math.sin(a0)])
      teethPts.push([tipR * Math.cos(a1), tipR * Math.sin(a1)])
      teethPts.push([tipR * Math.cos(a2), tipR * Math.sin(a2)])
      teethPts.push([rootR * Math.cos(a3), rootR * Math.sin(a3)])
    }
    const cs = contour(wasm, teethPts)
    const gear = cs.extrude(h)

    // Subtract bore cylinder if bore > 0.
    if (bore > 0) {
      const boreDiam = bore * w
      const boreR = boreDiam / 2
      const boreCyl = Manifold.cylinder(h + 0.1, boreR, boreR, 32)
      const m = gear.subtract(boreCyl)
      gear.delete()
      boreCyl.delete()
      return applyMirror(fitToSize(m, size), params)
    }

    return applyMirror(fitToSize(gear, size), params)
  },
}
