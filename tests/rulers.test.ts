// Unit tests for the pure ruler math in src/viewport/ruler.ts.
import { describe, expect, it } from 'vitest'
import {
  clampCanvasDim,
  distanceFromEdge,
  labelStepForSize,
  moveDeltaForDistance,
  worldAtDistance,
} from '../src/viewport/ruler'

describe('labelStepForSize', () => {
  it('labels every 50 mm on large canvases', () => {
    expect(labelStepForSize(200)).toBe(50)
    expect(labelStepForSize(256)).toBe(50)
    expect(labelStepForSize(120.1)).toBe(50)
  })
  it('labels every 20 mm on small canvases (≤ 120 mm)', () => {
    expect(labelStepForSize(120)).toBe(20)
    expect(labelStepForSize(80)).toBe(20)
    expect(labelStepForSize(50)).toBe(20)
  })
})

describe('distanceFromEdge', () => {
  it('measures from the front-left corner along +X / +Y', () => {
    // 256 mm canvas: half = 128. Box centered at origin has min edge at −10 → 118 mm from the edge.
    expect(distanceFromEdge(-10, 128)).toBeCloseTo(118, 9)
    expect(distanceFromEdge(0, 100)).toBe(100)
    expect(distanceFromEdge(50, 100)).toBe(150)
  })
  it('handles parts outside the canvas (negative distance)', () => {
    expect(distanceFromEdge(-140, 100)).toBe(-40)
  })
})

describe('worldAtDistance', () => {
  it('inverts distanceFromEdge', () => {
    expect(worldAtDistance(50, 100)).toBe(-50)
    expect(worldAtDistance(118, 128)).toBe(-10)
    expect(worldAtDistance(0, 128)).toBe(-128)
  })
  it('round-trips with distanceFromEdge', () => {
    for (const [dist, half] of [[0, 100], [50, 100], [118, 128], [400, 150]] as const) {
      expect(distanceFromEdge(worldAtDistance(dist, half), half)).toBeCloseTo(dist, 9)
    }
  })
})

describe('moveDeltaForDistance', () => {
  it('puts the bbox min exactly at the target distance from the edge', () => {
    // 256 mm canvas (half 128), bbox min at −10 (distance 118). Target 50 mm from the edge.
    expect(moveDeltaForDistance(-10, 50, 128)).toBeCloseTo(-68, 9)
    // Applying the delta: −10 + (−68) = −78; distance = −78 + 128 = 50.
    expect(distanceFromEdge(-10 + moveDeltaForDistance(-10, 50, 128), 128)).toBeCloseTo(50, 9)
  })
  it('moves toward the edge for smaller targets', () => {
    expect(moveDeltaForDistance(0, 20, 100)).toBeCloseTo(-80, 9)
  })
  it('is zero when already at the target', () => {
    expect(moveDeltaForDistance(-78, 50, 128)).toBeCloseTo(0, 9)
  })
})

describe('clampCanvasDim', () => {
  it('clamps to [50, 1000] and rounds to whole mm', () => {
    expect(clampCanvasDim(200)).toBe(200)
    expect(clampCanvasDim(49.6)).toBe(50)
    expect(clampCanvasDim(1001)).toBe(1000)
    expect(clampCanvasDim(255.4)).toBe(255)
    expect(clampCanvasDim(255.5)).toBe(256)
  })
})
