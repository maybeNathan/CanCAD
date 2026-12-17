// Geometry snap math — tests/snap.test.ts
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Doc, ShapeNode, Vec3 } from '../src/model/types'
import {
  docSnapCandidates,
  findSnapTarget,
  localSnapPoints,
  rotateEulerXYZ,
  worldSnapPoints,
} from '../src/viewport/snap'

function shape(over: Partial<ShapeNode> = {}): ShapeNode {
  return {
    id: 'n1',
    name: 'Box',
    parentId: null,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
    color: '#fff',
    hole: false,
    hidden: false,
    locked: false,
    type: 'shape',
    kind: 'box',
    size: [20, 10, 4],
    params: {},
    ...over,
  } as ShapeNode
}

function doc(nodes: Record<string, any>): Doc {
  return {
    version: 2,
    name: 't',
    nodes,
    settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] },
    assets: {},
  } as unknown as Doc
}

describe('localSnapPoints', () => {
  it('box: 8 corners + 12 edge midpoints + 6 face centers = 26', () => {
    const pts = localSnapPoints(shape())
    expect(pts).toHaveLength(26)
    // NOTE: the old expectations here ([10,5,2], [0,0,2], [-10,0,0], …) used
    // z = ±h/2 around a centered origin — WRONG. The local origin is the
    // footprint center at the BOTTOM: x/y at ±size/2, z from 0 to h.
    // corners at ±size/2 in x/y, z = 0 (bottom) and z = h (top)
    expect(pts).toContainEqual([10, 5, 4])
    expect(pts).toContainEqual([-10, -5, 0])
    // edge midpoint: vertical edge at mid-height
    expect(pts).toContainEqual([10, 5, 2])
    // face centers: bottom [0,0,0], top [0,0,h], sides at z = h/2
    expect(pts).toContainEqual([0, 0, 0])
    expect(pts).toContainEqual([0, 0, 4])
    expect(pts).toContainEqual([-10, 0, 2])
    expect(pts).toContainEqual([0, -5, 2])
  })

  it('round kinds: bottom center + top center + middle only', () => {
    // NOTE: the old expectation ([0,0,0], [0,0,5], [0,0,-5]) assumed a
    // centered origin (z = ±h/2) — WRONG. Base is at z = 0, top at z = h.
    const pts = localSnapPoints(shape({ kind: 'cylinder', size: [6, 6, 10] }))
    expect(pts).toEqual([
      [0, 0, 0],
      [0, 0, 10],
      [0, 0, 5],
    ])
    for (const kind of ['cone', 'sphere', 'torus', 'tube', 'nut', 'screw'] as const) {
      expect(localSnapPoints(shape({ kind }))).toHaveLength(3)
    }
  })
})

describe('rotateEulerXYZ', () => {
  it('matches THREE.Euler order XYZ', () => {
    const cases: Array<[Vec3, Vec3]> = [
      [[1, 2, 3], [0, 0, 0]],
      [[1, 0, 0], [0, 0, 90]],
      [[0, 1, 0], [90, 0, 0]],
      [[1, 2, 3], [30, 45, 60]],
      [[-4, 5, -6], [17, -33, 152]],
      [[0.5, -1.5, 2.25], [180, 90, -45]],
    ]
    const v = new THREE.Vector3()
    for (const [vec, rot] of cases) {
      v.set(vec[0], vec[1], vec[2])
      const e = new THREE.Euler(rot[0] * Math.PI / 180, rot[1] * Math.PI / 180, rot[2] * Math.PI / 180, 'XYZ')
      v.applyEuler(e)
      const got = rotateEulerXYZ(vec, rot)
      expect(got[0]).closeTo(v.x, 1e-9)
      expect(got[1]).closeTo(v.y, 1e-9)
      expect(got[2]).closeTo(v.z, 1e-9)
    }
  })
})

describe('worldSnapPoints', () => {
  it('translates by position', () => {
    const pts = worldSnapPoints(shape({ transform: { position: [100, -20, 5], rotation: [0, 0, 0] } }))
    expect(pts.every((p) => p.nodeId === 'n1')).toBe(true)
    // top corner (10,5,h=4) + pos — old expectation [110,-25,7] assumed the
    // centered origin (corner z = ±h/2), which was wrong
    expect(pts.map((p) => p.point)).toContainEqual([110, -25, 9])
  })

  it('rotates around the node origin before translating', () => {
    // 90° about Z: local top corner (10,5,4) -> (-5,10,4) (allow float noise
    // from cos(90°)). Old expectation used the corner (10,5,±h/2) of the
    // centered-origin convention, which was wrong.
    const pts = worldSnapPoints(shape({ transform: { position: [0, 0, 0], rotation: [0, 0, 90] } }))
    const near = pts.find((p) =>
      Math.abs(p.point[0] + 5) < 1e-6 && Math.abs(p.point[1] - 10) < 1e-6 && Math.abs(p.point[2] - 4) < 1e-6)
    expect(near).toBeDefined()
  })

  it('box at position: top corner + bottom center, nothing below the base', () => {
    // 10x20x30 box at [100,0,0]: top corner (5,10,30)+pos and bottom center
    // (0,0,0)+pos; with the bottom-origin convention no point may have z < 0.
    const pts = worldSnapPoints(
      shape({ size: [10, 20, 30], transform: { position: [100, 0, 0], rotation: [0, 0, 0] } }),
    )
    const points = pts.map((p) => p.point)
    expect(points).toContainEqual([105, 10, 30]) // top corner
    expect(points).toContainEqual([100, 0, 0]) // bottom center
    expect(points.every((p) => p[2] >= 0)).toBe(true)
  })
})

describe('docSnapCandidates', () => {
  it('includes top-level visible shapes, skips groups/children/hidden/excluded', () => {
    const d = doc({
      a: shape({ id: 'a' }),
      b: shape({ id: 'b', hidden: true }),
      g: { id: 'g', type: 'group', parentId: null, children: ['c'], transform: { position: [0, 0, 0], rotation: [0, 0, 0] } },
      c: shape({ id: 'c', parentId: 'g', transform: { position: [0, 0, 0], rotation: [0, 0, 0] } }),
    })
    const all = docSnapCandidates(d, new Set())
    expect(all.every((p) => p.nodeId === 'a')).toBe(true)
    expect(all).toHaveLength(26)
    expect(docSnapCandidates(d, new Set(['a']))).toHaveLength(0)
  })
})

describe('findSnapTarget', () => {
  // fake projection: 1 world mm = 10 px, origin at 0,0
  const project = (p: Vec3) => ({ x: p[0] * 10, y: p[1] * 10 })
  const cands = [
    { nodeId: 'x', point: [0, 0, 0] as Vec3 },
    { nodeId: 'y', point: [1, 0, 0] as Vec3 },
    { nodeId: 'z', point: [5, 5, 0] as Vec3 },
  ]

  it('picks the nearest candidate within threshold', () => {
    const t = findSnapTarget(cands, project, { x: 8, y: 3 }, 12)
    expect(t?.nodeId).toBe('y') // 2px away, vs z at ~30px
  })

  it('returns null when nothing is within threshold', () => {
    expect(findSnapTarget(cands, project, { x: 100, y: 100 }, 12)).toBeNull()
  })

  it('excludes moving nodes', () => {
    const t = findSnapTarget(cands, project, { x: 2, y: 1 }, 12, (id) => id === 'y')
    expect(t?.nodeId).toBe('x')
  })

  it('respects the threshold boundary (inclusive)', () => {
    const single = [{ nodeId: 'x', point: [0, 0, 0] as Vec3 }]
    // exactly thresholdPx away → snaps (condition is dist > threshold)
    expect(findSnapTarget(single, project, { x: 10, y: 0 }, 10)?.nodeId).toBe('x')
    expect(findSnapTarget(single, project, { x: 10.5, y: 0 }, 10)).toBeNull()
  })

  it('handles projection returning null (behind camera)', () => {
    const proj = (p: Vec3) => (p[0] > 0 ? { x: p[0] * 10, y: p[1] * 10 } : null)
    const t = findSnapTarget(cands, proj, { x: -2, y: 0 }, 50)
    expect(t?.nodeId).not.toBe('x')
  })
})
describe('localSnapPoints box set (edge midpoints are not corners)', () => {
  it('has 26 distinct points with true edge midpoints', () => {
    const pts = localSnapPoints(shape({ size: [10, 20, 30] }))
    const keys = new Set(pts.map((p) => p.join(',')))
    expect(pts.length).toBe(26)
    expect(keys.size).toBe(26)
    for (const m of [[5, 0, 0], [0, -10, 0], [-5, 0, 30], [0, 10, 30], [5, 10, 15], [-5, -10, 15]]) {
      expect(keys.has(m.join(','))).toBe(true)
    }
  })
})
