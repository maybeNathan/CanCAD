// STEP import spike — round-trip test for the desired importStep API.
// Exports a CanCAD box recipe to STEP via the existing exporter, then
// imports it back through the B-rep core and asserts the geometry.
// This defines the API for Nathan's biggest file-I/O gap: STEP import.

import { describe, it, expect, beforeAll } from 'vitest'
import Module from 'manifold-3d'
import initOC from 'replicad-opencascadejs'
import * as R from 'replicad'
import { initCore, exportStep } from '../src/brep/core'

let boxStep: Uint8Array

beforeAll(async () => {
  const oc = await initOC()
  initCore(oc)
  const manifold = await Module()
  manifold.setup()
  R.setManifold(manifold)
  // 20x20x20 box, CanCAD convention: centered in X/Y, base at z=0.
  boxStep = await exportStep([{ kind: 'box', size: [20, 20, 20] }])
  expect(boxStep.length).toBeGreaterThan(100)
}, 30_000)

function meshBBox(mesh: { positions: Float32Array }) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (p[i + k] < min[k]) min[k] = p[i + k]
      if (p[i + k] > max[k]) max[k] = p[i + k]
    }
  }
  return { min, max }
}

describe('STEP import (spike)', () => {
  it('exports a non-trivial STEP file for a box', () => {
    // sanity: the exporter already works; guard the round-trip premise
    const text = new TextDecoder().decode(boxStep.slice(0, 4096))
    expect(text).toContain('ISO-10303-21')
  })

  it('importStep round-trips a box: watertight-ish mesh with correct bbox', async () => {
    const { importStep } = await import('../src/brep/core')
    const mesh = await importStep(boxStep)
    expect(mesh.positions.length).toBeGreaterThan(0)
    expect(mesh.indices.length).toBeGreaterThan(0)
    expect(mesh.indices.length % 3).toBe(0)
    // every index must reference a real vertex
    const nv = mesh.positions.length / 3
    for (let i = 0; i < mesh.indices.length; i++) {
      expect(mesh.indices[i]).toBeLessThan(nv)
    }
    const { min, max } = meshBBox(mesh)
    for (let k = 0; k < 3; k++) {
      expect(max[k] - min[k]).toBeCloseTo(20, 1)
    }
    // CanCAD convention: centered in X/Y, base at z=0
    expect((min[0] + max[0]) / 2).toBeCloseTo(0, 1)
    expect((min[1] + max[1]) / 2).toBeCloseTo(0, 1)
    expect(min[2]).toBeCloseTo(0, 1)
  })

  it('importStep rejects garbage input', async () => {
    const { importStep } = await import('../src/brep/core')
    const garbage = new TextEncoder().encode('this is not a STEP file')
    await expect(importStep(garbage)).rejects.toThrow()
  })
})