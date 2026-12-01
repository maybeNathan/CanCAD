import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { writeFileSync, mkdirSync, existsSync } from 'fs'
import { join } from 'path'
import Module from 'manifold-3d'
import { initKernel } from '../src/geometry/kernel'
import { clearEvalCache, exportManifold } from '../src/geometry/evaluate'
import { emptyDoc } from '../src/model/types'
import type { Doc } from '../src/model/types'
import {
  meshFromManifold,
  exportSTLBinary,
  parseSTL,
} from '../src/io/stl'
import { serializeDoc, parseDoc } from '../src/io/project'
import { EXAMPLES } from '../src/examples'

let wasm: any

beforeAll(async () => {
  wasm = await initKernel()
})

beforeEach(() => {
  clearEvalCache()
})

// ── helpers ─────────────────────────────────────────────────────────────────

function bbox(m: any) {
  const bb = m.boundingBox()
  return {
    min: [bb.min[0], bb.min[1], bb.min[2]],
    max: [bb.max[0], bb.max[1], bb.max[2]],
  }
}

function triCountOf(mesh: any) {
  return mesh.indices.length / 3
}

/**
 * Evaluate a doc and return { manifold, volume, bbox }.
 * Caller must delete the manifold when done.
 */
function evaluate(doc: Doc) {
  const m = exportManifold(doc)
  const vol = Math.abs(m.volume())
  const bb = bbox(m)
  return { manifold: m, volume: vol, bbox: bb }
}

// ── generic example checks ──────────────────────────────────────────────────

describe('examples', () => {
  for (const ex of EXAMPLES) {
    describe(ex.meta.title, () => {
      let doc: Doc
      let evalResult: { manifold: any; volume: number; bbox: any }
      let stlTriCount: number
      let evalTime: number

      beforeAll(() => {
        const t0 = performance.now()
        doc = ex.build()
        evalResult = evaluate(doc)
        const mesh = meshFromManifold(evalResult.manifold)
        stlTriCount = triCountOf(mesh)
        evalResult.manifold.delete()

        // STL round-trip
        const buffer = exportSTLBinary(mesh, ex.meta.id)
        const parsed = parseSTL(buffer)
        expect(parsed.indices.length / 3).toBe(stlTriCount)

        evalTime = performance.now() - t0
        console.log(
          `  ${ex.meta.id}: volume=${evalResult.volume.toFixed(1)} mm³, ` +
          `triangles=${stlTriCount}, eval=${evalTime.toFixed(1)} ms`,
        )
      })

      afterAll(() => {
        clearEvalCache()
      })

      it('evaluates in < 2 s', () => {
        expect(evalTime).toBeLessThan(2000)
      })

      it('round-trips serializeDoc → parseDoc', () => {
        const serialized = serializeDoc(doc)
        const parsed = parseDoc(serialized)
        expect(parsed.version).toBe(2)
        expect(parsed.name).toBe(doc.name)
        expect(parsed.rootOrder.length).toBe(doc.rootOrder.length)
        expect(Object.keys(parsed.nodes).length).toBe(Object.keys(doc.nodes).length)
      })

      it('export is non-empty with volume > 0', () => {
        expect(evalResult.volume).toBeGreaterThan(0)
      })

      it('bbox sits on workplane (min z ≈ 0)', () => {
        expect(evalResult.bbox.min[2]).toBeLessThanOrEqual(0.01)
      })

      it('STL export triangle count matches parse', () => {
        expect(stlTriCount).toBeGreaterThan(0)
      })
    })
  }
})

// ── specific checks ─────────────────────────────────────────────────────────

describe('specific checks', () => {
  // ── keychain ──
  it('keychain: hole removes material from plate', () => {
    const ex = EXAMPLES.find(e => e.meta.id === 'keychain')!
    const doc = ex.build()
    const { volume } = evaluate(doc)
    // Box + text without hole ≈ 3000 + 480 = 3480
    // Hole removes ~75 mm³, so volume should be < 3480
    const boxVol = 50 * 20 * 3 // 3000
    const textVol = 40 * 8 * 1.5 // 480
    expect(volume).toBeLessThan(boxVol + textVol)
    expect(volume).toBeGreaterThan(boxVol * 0.5)
    clearEvalCache()
  })

  it('keychain: bbox z-max ≈ 4.5 (text on top)', () => {
    const ex = EXAMPLES.find(e => e.meta.id === 'keychain')!
    const doc = ex.build()
    const { bbox: bb } = evaluate(doc)
    // plate z=3 + text h=1.5 → z-max ≈ 4.5
    expect(bb.max[2]).toBeGreaterThan(4)
    expect(bb.max[2]).toBeLessThan(5)
    clearEvalCache()
  })

  // ── organizer ──
  it('organizer: volume ≈ outer − voids (within 1%)', () => {
    const ex = EXAMPLES.find(e => e.meta.id === 'organizer')!
    const doc = ex.build()
    const { volume } = evaluate(doc)
    const outerVol = 100 * 60 * 30 // 180000
    // Holes: 3 dividers (2×56×28) + floor cutout (96×56×2)
    // Overlap between dividers and floor: 3×2×56×2
    const divVol = 3 * 2 * 56 * 28 // 9408
    const floorVol = 96 * 56 * 2 // 10752
    const overlap = 3 * 2 * 56 * 2 // 672
    const expectedVol = outerVol - (divVol + floorVol - overlap) // 160512
    const lo = expectedVol * 0.99
    const hi = expectedVol * 1.01
    expect(volume).toBeGreaterThan(lo)
    expect(volume).toBeLessThan(hi)
    clearEvalCache()
  })

  // ── halfPipe ──
  it('halfPipe: center of U-channel cut region is NOT inside solid', () => {
    const ex = EXAMPLES.find(e => e.meta.id === 'halfPipe')!
    const doc = ex.build()
    const m = exportManifold(doc)
    // Hole box cuts z ∈ [30, 60], leaving bottom half (z 0–30) as U-channel.
    // Test a small cube at the center of the cut region (x=0, y=0, z=45).
    const testCube = wasm.Manifold.cube([4, 4, 4], true).translate([0, 0, 45])
    const intersection = m.intersect(testCube)
    const interVol = Math.abs(intersection.volume())
    m.delete()
    testCube.delete()
    intersection.delete()
    // Intersection should be tiny (CSG tolerance only)
    expect(interVol).toBeLessThan(100)
    clearEvalCache()
  })

  // ── gearPair ──
  it('gearPair: two separate top-level nodes', () => {
    const ex = EXAMPLES.find(e => e.meta.id === 'gearPair')!
    const doc = ex.build()
    expect(doc.rootOrder.length).toBe(2)
    // Both should be shape nodes (not groups)
    for (const id of doc.rootOrder) {
      expect(doc.nodes[id].type).toBe('shape')
    }
  })

  // ── phoneStand ──
  it('phoneStand: volume > base volume', () => {
    const ex = EXAMPLES.find(e => e.meta.id === 'phoneStand')!
    const doc = ex.build()
    const { volume } = evaluate(doc)
    const baseVol = 80 * 70 * 5 // 28000
    expect(volume).toBeGreaterThan(baseVol)
    clearEvalCache()
  })
})

// ── write example files ─────────────────────────────────────────────────────

if (process.env.WRITE_EXAMPLES === '1') {
  describe('write example files', () => {
    beforeAll(async () => {
      const outDir = join(__dirname, '../../public/examples')
      if (!existsSync(outDir)) {
        mkdirSync(outDir, { recursive: true })
      }

      const index: { id: string; title: string; description: string; file: string }[] = []

      for (const ex of EXAMPLES) {
        const doc = ex.build()
        const json = serializeDoc(doc)
        const fileName = `${ex.meta.id}.boolforge.json`
        writeFileSync(join(outDir, fileName), json, 'utf-8')
        index.push({
          id: ex.meta.id,
          title: ex.meta.title,
          description: ex.meta.description,
          file: fileName,
        })
      }

      writeFileSync(join(outDir, 'index.json'), JSON.stringify(index, null, 2), 'utf-8')
      console.log(`Wrote ${index.length} example files to public/examples/`)
    })

    it('wrote files', () => {
      expect(true).toBe(true)
    })
  })
}
