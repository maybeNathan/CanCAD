// ISO 60-degree metric thread profile + helical surface mesh generation.
// Pure math: no wasm, no manifold. Covered by tests/thread.test.ts.
//
// Geometry model: the threaded rod is the radial graph r(theta, z) over a
// (theta, z) grid, closed with fan caps at z=0 and z=len. The profile is the
// ISO truncated 60-degree wave in the helical phase u = z -/+ p*theta/(2pi),
// so the crest traces a true helix (not a twist-extruded horizontal section).

export interface ThreadSpec {
  d: number // nominal (major) diameter, mm
  pitch: number // coarse pitch, mm
}

// ISO 261 coarse preferred sizes, M2..M10 (CanCAD's useful range).
export const ISO_COARSE: Record<string, ThreadSpec> = {
  M2: { d: 2, pitch: 0.4 },
  'M2.5': { d: 2.5, pitch: 0.45 },
  M3: { d: 3, pitch: 0.5 },
  M4: { d: 4, pitch: 0.7 },
  M5: { d: 5, pitch: 0.8 },
  M6: { d: 6, pitch: 1.0 },
  M8: { d: 8, pitch: 1.25 },
  M10: { d: 10, pitch: 1.5 },
}

const ENTRIES = Object.values(ISO_COARSE)

// Coarse pitch of the ISO size nearest to nominal diameter d.
export function pitchForDiameter(d: number): number {
  let best = ENTRIES[0]
  for (const e of ENTRIES) {
    if (Math.abs(e.d - d) < Math.abs(best.d - d)) best = e
  }
  return best.pitch
}

const SQRT3 = Math.sqrt(3)

// Radius of the ISO truncated 60-degree profile at axial phase u (mm from the
// crest centre; any real value — wrapped internally). One pitch:
//   crest flat  p/8  at major radius R = d/2          (u = 0)
//   flanks      |dr/du| = sqrt(3)  (60 deg included)
//   root flat   p/4  at minor radius R3 = R - 5H/8    (u = +/-p/2)
// where H = p*sqrt(3)/2 is the fundamental triangle height
// (H/8 crest + H/4 root truncations of the ISO basic profile).
export function profileRadius(u: number, d: number, pitch: number): number {
  const p = pitch
  // Wrap u into [-p/2, p/2), then take distance from the crest centre.
  const a = Math.abs((((u + p / 2) % p) + p) % p - p / 2)
  const R = d / 2
  const H = (p * SQRT3) / 2
  const R3 = R - (5 * H) / 8
  const crestHalf = p / 16 // half of the p/8 crest flat
  const rootEdge = (3 * p) / 8 // flank ends here; p/4 root flat beyond
  if (a <= crestHalf) return R
  if (a <= rootEdge) return R - SQRT3 * (a - crestHalf)
  return R3
}

// Radius of the helical surface at polar angle theta and height z.
// Right-hand thread: the crest rises with theta (phase u = z - p*theta/2pi).
// leftHand=true mirrors the helix (u = z + p*theta/2pi).
export function radiusAt(
  theta: number,
  z: number,
  d: number,
  pitch: number,
  leftHand = false,
): number {
  const phase = z - (leftHand ? -1 : 1) * ((pitch * theta) / (2 * Math.PI))
  return profileRadius(phase, d, pitch)
}

export interface ThreadMesh {
  numProp: number
  vertProperties: Float32Array
  triVerts: Uint32Array
}

// Build a closed triangle mesh of an external threaded rod spanning
// z = 0..len at major diameter d and given pitch.
//
// Resolution: 64 theta steps; ~24 z samples per pitch (so the p/16-scale
// profile features are resolved), capped at 3000 rows for very long/fine rods
// (extreme cases alias the profile but stay watertight).
//
// Winding is outward (CCW seen from outside) and the seam is welded by index
// wrap, so the surface is closed and orientable: Manifold.ofMesh accepts it
// as-is. Vertex layout: [row j][col i] grid (j = 0..nZ, i = 0..nTheta-1),
// then the bottom cap centre, then the top cap centre.
export function buildThreadMesh(
  d: number,
  pitch: number,
  len: number,
  opts: { leftHand?: boolean } = {},
): ThreadMesh {
  const leftHand = Boolean(opts.leftHand)
  const nTheta = 64
  const nZ = Math.max(24, Math.min(3000, Math.round((len / pitch) * 24)))
  const nVerts = nTheta * (nZ + 1) + 2
  const vp = new Float32Array(nVerts * 3)
  const bottomCentre = nTheta * (nZ + 1)
  const topCentre = bottomCentre + 1

  for (let j = 0; j <= nZ; j++) {
    const z = (len * j) / nZ
    for (let i = 0; i < nTheta; i++) {
      const theta = (2 * Math.PI * i) / nTheta
      const r = radiusAt(theta, z, d, pitch, leftHand)
      const k = (j * nTheta + i) * 3
      vp[k] = r * Math.cos(theta)
      vp[k + 1] = r * Math.sin(theta)
      vp[k + 2] = z
    }
  }
  vp[bottomCentre * 3 + 2] = 0
  vp[topCentre * 3 + 2] = len

  const at = (i: number, j: number) => j * nTheta + (((i % nTheta) + nTheta) % nTheta)
  const tris: number[] = []
  // Side quads (a,b,c,e) split into two outward-wound triangles.
  for (let j = 0; j < nZ; j++) {
    for (let i = 0; i < nTheta; i++) {
      const a = at(i, j)
      const b = at(i + 1, j)
      const c = at(i + 1, j + 1)
      const e = at(i, j + 1)
      tris.push(a, b, c, a, c, e)
    }
  }
  // Bottom cap (outward = -z): fan (centre, i+1, i).
  for (let i = 0; i < nTheta; i++) {
    tris.push(bottomCentre, at(i + 1, 0), at(i, 0))
  }
  // Top cap (outward = +z): fan (centre, i, i+1).
  for (let i = 0; i < nTheta; i++) {
    tris.push(topCentre, at(i, nZ), at(i + 1, nZ))
  }

  return {
    numProp: 3,
    vertProperties: vp,
    triVerts: Uint32Array.from(tris),
  }
}