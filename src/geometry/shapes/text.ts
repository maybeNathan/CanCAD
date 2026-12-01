import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { bounds2, type Point2 } from './_helpers'
import { roundedPrism, FILLET_PARAMS, readFilletParams } from '../fillet'
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js'

// Typeface JSON is imported statically (Vite bundles it as a JS module).
import helvBoldJson from 'three/examples/fonts/helvetiker_bold.typeface.json'
import helvRegJson from 'three/examples/fonts/helvetiker_regular.typeface.json'
import optiBoldJson from 'three/examples/fonts/optimer_bold.typeface.json'
import gentisBoldJson from 'three/examples/fonts/gentilis_bold.typeface.json'

const FONTS: Record<string, any> = {
  helvetiker_bold: helvBoldJson,
  helvetiker_regular: helvRegJson,
  optimer_bold: optiBoldJson,
  gentilis_bold: gentisBoldJson,
}

const FONT_OPTIONS = Object.keys(FONTS)

let loader: any = null

// Text: extruded 2D font outlines. Each THREE.Shape becomes one CrossSection
// with all its contours (outer + holes) using EvenOdd fill, extruded to height.
export const def: ShapeDef = {
  kind: 'text',
  label: 'Text',
  category: 'text',
  defaultSize: [40, 12, 5],
  defaultColor: '#3a3a3a',
  params: [
    { key: 'text', label: 'Text', type: 'string', default: 'TEXT' },
    { key: 'font', label: 'Font', type: 'select', default: 'helvetiker_bold', options: FONT_OPTIONS },
    ...FILLET_PARAMS,
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>, ctx: any) {
    const { Manifold, CrossSection } = wasm
    const text = params?.text === undefined ? 'TEXT' : String(params.text)
    const fontKey = FONT_OPTIONS.includes(String(params?.font)) ? String(params.font) : 'helvetiker_bold'
    const [w, d, h] = size
    const { top, bottom, style } = readFilletParams(params)

    // Empty string → tiny box so bbox logic never sees a degenerate extent.
    if (text.trim() === '') {
      return Manifold.cube([0, 0, 0])
    }

    if (!loader) loader = new FontLoader()
    const font = loader.parse(FONTS[fontKey])
    const glyphs = font.generateShapes(text, 10)

    const sections: any[] = []
    for (const shape of glyphs) {
      const pts = shape.extractPoints(6)
      const contours: Point2[][] = [pts.shape.map((p: any) => [p.x, p.y] as Point2)]
      for (const hole of pts.holes) contours.push(hole.map((p: any) => [p.x, p.y] as Point2))
      sections.push(new CrossSection(contours, 'EvenOdd'))
    }

    if (sections.length === 0) {
      return applyMirror(fitToSize(Manifold.cube([0.01, 0.01, 0.01], true).translate([0, 0, 0.005]), size), params)
    }

    let cs: any = sections[0]
    for (let i = 1; i < sections.length; i++) {
      const prev = cs
      cs = CrossSection.union(cs, sections[i])
      prev.delete()
      sections[i].delete()
    }
    sections.length = 0

    if (top <= 0 && bottom <= 0) {
      const extruded = cs.extrude(h)
      cs.delete()
      return applyMirror(fitToSize(extruded, size), params)
    }

    // Filleted path: build profile at final footprint size.
    const m = roundedPrism(wasm, cs, h, { top, bottom, style })
    cs.delete() // roundedPrism does not consume its profile
    return applyMirror(fitToSize(m, size), params)
  },
}

// Bounding box of raw 2D points (exported for tests/debugging).
export { bounds2 }
