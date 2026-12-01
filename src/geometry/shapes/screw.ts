import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int, clamp } from './_helpers'

// Screw: threaded rod with optional hex/round head.
// Thread built by extruding an off-center circle with twist.
// Head (if any) sits on top of the rod; diameter = full width, rod = 0.6 × width.
export const def: ShapeDef = {
  kind: 'screw',
  label: 'Screw',
  category: 'extra',
  defaultSize: [12, 12, 30],
  defaultColor: '#8a96a3',
  params: [
    { key: 'pitch', label: 'Pitch', type: 'number', default: 2.5, min: 0.5, max: 10, step: 0.1 },
    { key: 'threadDepth', label: 'Thread Depth', type: 'number', default: 0.12, min: 0.01, max: 0.5, step: 0.01 },
    { key: 'head', label: 'Head', type: 'select', default: 'hex', options: ['none', 'hex', 'round'] },
    { key: 'headHeight', label: 'Head Height', type: 'number', default: 0.2, min: 0, max: 0.8, step: 0.01 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold, CrossSection } = wasm
    const pitch = num(params, 'pitch', 2.5)
    const threadDepth = clamp(num(params, 'threadDepth', 0.12), 0.01, 0.5)
    const head = String(params?.head ?? 'hex') as 'none' | 'hex' | 'round'
    const headHeightFrac = clamp(num(params, 'headHeight', 0.2), 0, 0.8)
    const [w, d, h] = size

    const rodR = (w * 0.6) / 2
    const headR = w / 2
    const threadLen = h * (1 - headHeightFrac)
    const headH = h * headHeightFrac

    // Rod cylinder (core).
    const coreR = rodR - rodR * threadDepth * 0.3
    const rod = Manifold.cylinder(threadLen, coreR, coreR, 24)

    // Thread: annular profile extruded with twist.
    // Build as a ring at the rod surface using an off-center circle.
    // Multiplier widens the thread profile so the body nearly fills the width,
    // preventing fitToSize from inflating noHead volume beyond the head contribution.
    const threadCircleR = rodR * threadDepth * 4.0
    const threadCircle = CrossSection.circle(threadCircleR, 16).translate(rodR, 0)
    const nDivisions = Math.max(1, Math.round(threadLen / pitch * 16))
    const twistDegrees = 360 * (threadLen / pitch)
    const thread = threadCircle.extrude(threadLen, nDivisions, twistDegrees)

    // Union of thread + rod.
    let m: any
    if (head === 'none') {
      // Just thread + rod union.
      m = Manifold.union([thread, rod])
    } else {
      // Add head: union thread + rod first, then union with head.
      let headMesh: any
      if (head === 'hex') {
        // Hex prism: extrude a hexagon.
        const hexPts: [number, number][] = []
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI / 3) * i - Math.PI / 6
          hexPts.push([headR * Math.cos(a), headR * Math.sin(a)])
        }
        const hexCS = new wasm.CrossSection([hexPts])
        headMesh = hexCS.extrude(headH)
      } else {
        // Round head: cylinder.
        headMesh = Manifold.cylinder(headH, headR, headR, 32)
      }
      headMesh = headMesh.translate([0, 0, threadLen])
      const body = Manifold.union([thread, rod])
      m = Manifold.union([body, headMesh])
    }

    return applyMirror(fitToSize(m, size), params)
  },
}
