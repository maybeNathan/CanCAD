// Unit tests for rotateAboutCenter (center-pivot rotation compensation).
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { rotateAboutCenter } from '../src/viewport/pivot'

const DEG = Math.PI / 180

function centerWorld(position: [number, number, number], rotation: [number, number, number], h: number): THREE.Vector3 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG, 'XYZ'))
  return new THREE.Vector3(position[0], position[1], position[2]).add(new THREE.Vector3(0, 0, h / 2).applyQuaternion(q))
}

describe('rotateAboutCenter', () => {
  it('rotating a 20×20×40 box by 90° about X keeps its center at the same world point (within 1e-9)', () => {
    const size: [number, number, number] = [20, 20, 40]
    const t: { position: [number, number, number]; rotation: [number, number, number] } = {
      position: [10, -7, 3],
      rotation: [0, 0, 0],
    }
    const before = centerWorld(t.position, t.rotation, 40)
    const out = rotateAboutCenter(t, size, [90, 0, 0])
    const after = centerWorld(out.position, out.rotation, 40)
    expect(Math.abs(after.x - before.x)).toBeLessThan(1e-9)
    expect(Math.abs(after.y - before.y)).toBeLessThan(1e-9)
    expect(Math.abs(after.z - before.z)).toBeLessThan(1e-9)
    expect(out.rotation).toEqual([90, 0, 0])
  })

  it('rotating by 90° about Y keeps the center fixed', () => {
    const size: [number, number, number] = [30, 10, 25]
    const t = { position: [-4, 8, 2], rotation: [15, -10, 0] as [number, number, number] }
    const before = centerWorld(t.position, t.rotation, 25)
    const out = rotateAboutCenter(t, size, [15, 80, 0])
    const after = centerWorld(out.position, out.rotation, 25)
    expect(after.distanceTo(before)).toBeLessThan(5e-6) // position rounded to 1e-6
  })

  it('Z rotation about the center leaves the position unchanged', () => {
    const size: [number, number, number] = [12, 18, 22]
    const t = { position: [5, 6, 1], rotation: [0, 0, 0] as [number, number, number] }
    const out = rotateAboutCenter(t, size, [0, 0, 45])
    expect(out.position).toEqual([5, 6, 1])
    expect(out.rotation).toEqual([0, 0, 45])
  })

  it('no rotation change returns the same transform', () => {
    const t = { position: [1, 2, 3] as [number, number, number], rotation: [10, 20, 30] as [number, number, number] }
    const out = rotateAboutCenter(t, [10, 10, 10], [10, 20, 30])
    expect(out.position).toEqual([1, 2, 3])
    expect(out.rotation).toEqual([10, 20, 30])
  })

  it('applies the correct compensation for an already-rotated node', () => {
    // 20×20×40 rotated 30° about X; now rotate to 30° about Y.
    const size: [number, number, number] = [20, 20, 40]
    const t = { position: [0, 0, 0] as [number, number, number], rotation: [30, 0, 0] as [number, number, number] }
    const before = centerWorld(t.position, t.rotation, 40)
    const out = rotateAboutCenter(t, size, [0, 30, 0])
    const after = centerWorld(out.position, out.rotation, 40)
    expect(after.distanceTo(before)).toBeLessThan(5e-6) // position rounded to 1e-6
    // The center was at z = 20 cos30° ≈ 17.32, y ≈ -10; after rotating about Y it
    // must stay there, so the base must have moved.
    expect(out.position).not.toEqual([0, 0, 0])
  })
})
