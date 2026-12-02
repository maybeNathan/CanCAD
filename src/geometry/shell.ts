// Shell / hollow (NodeBase.shell). Works on ANY manifold — parametric shapes, groups and imported
// STL meshes alike — so it cannot rely on OpenCascade. Implementation: see task brief (voxel SDF +
// Manifold.levelSet). Contract: returns a NEW manifold (caller frees the input), never throws for
// valid input; thickness >= the part's half-thickness → returns a copy of the input unchanged.
import type { ShellSpec } from '../model/types'

export function shellManifold(wasm: any, m: any, spec: ShellSpec): any {
  void wasm
  void spec
  return m.translate([0, 0, 0]) // STUB: copy, no hollowing yet
}
