// BoolForge — SVG import pure functions.
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { svgShapesToContours } from '../src/io/svg'

// ── helpers ──────────────────────────────────────────────────────────────────

/** Build a THREE.Shape from a list of [x,y] points (CCW or CW). */
function shapeFromPoints(points: [number, number][]): THREE.Shape {
  const s = new THREE.Shape()
  if (points.length === 0) return s
  s.moveTo(points[0][0], points[0][1])
  for (let i = 1; i < points.length; i++) {
    s.lineTo(points[i][0], points[i][1])
  }
  s.closePath()
  return s
}

/** Build a THREE.Shape with a hole. */
function shapeWithHole(outer: [number, number][], hole: [number, number][]): THREE.Shape {
  const s = shapeFromPoints(outer)
  if (hole.length > 0) {
    s.holes.push(new THREE.Path().setFromPoints(hole.map((p) => new THREE.Vector2(p[0], p[1]))))
  }
  return s
}

// ── svgShapesToContours ──────────────────────────────────────────────────────

describe('svgShapesToContours', () => {
  it('converts a square to a polygon, flipping Y', () => {
    // Square in THREE.Shape coords: [0,0] → [10,0] → [10,10] → [0,10]
    // After flip Y: [0,0] → [10,0] → [10,-10] → [0,-10]
    const shapes = [shapeFromPoints([[0, 0], [10, 0], [10, 10], [0, 10]])]
    const polygons = svgShapesToContours(shapes)
    expect(polygons.length).toBe(1)
    // One polygon with one outer ring
    expect(polygons[0].length).toBe(1)
    // Outer ring should have many points (extractPoints(12) interpolates)
    expect(polygons[0][0].length).toBeGreaterThan(3)
    // Check that Y is flipped: original y-range [0,10] → flipped range [0,-10]
    const ys = polygons[0][0].map((p) => p[1])
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(5) // Y range preserved after flip
    expect(ys.some((y) => y < 0)).toBe(true) // at least one negative Y
  })

  it('skips empty shapes', () => {
    const shapes = [new THREE.Shape()]
    expect(svgShapesToContours(shapes)).toEqual([])
  })

  it('handles shapes with holes', () => {
    const outer: [number, number][] = [[0, 0], [20, 0], [20, 20], [0, 20]]
    const hole: [number, number][] = [[5, 5], [15, 5], [15, 15], [5, 15]]
    const shapes = [shapeWithHole(outer, hole)]
    const polygons = svgShapesToContours(shapes)
    expect(polygons.length).toBe(1)
    // One polygon with outer + hole = 2 rings
    expect(polygons[0].length).toBe(2)
  })

  it('returns empty array for no shapes', () => {
    expect(svgShapesToContours([])).toEqual([])
  })
})
