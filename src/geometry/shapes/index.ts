import type { ShapeDef, ShapeKind } from '../../model/types'
import { def as box } from './box'
import { def as cylinder } from './cylinder'
import { def as sphere } from './sphere'
import { def as cone } from './cone'
import { def as torus } from './torus'
import { def as wedge } from './wedge'
import { def as pyramid } from './pyramid'
import { def as tube } from './tube'
import { def as halfSphere } from './halfSphere'
import { def as paraboloid } from './paraboloid'
import { def as roof } from './roof'
import { def as polygon } from './polygon'
import { def as star } from './star'
import { def as heart } from './heart'
import { def as roundRoof } from './roundRoof'
import { def as icosahedron } from './icosahedron'
import { def as gear } from './gear'
import { def as arrow } from './arrow'
import { def as screw } from './screw'
import { def as nut } from './nut'
import { def as spring } from './spring'
import { def as thread } from './thread'
import { def as threadedHole } from './threadedHole'
import { def as text } from './text'
import { def as mesh } from './mesh'

// Registry of all built-in shapes, keyed by kind.
export const SHAPES: Partial<Record<ShapeKind, ShapeDef>> = {
  box,
  cylinder,
  sphere,
  cone,
  torus,
  wedge,
  pyramid,
  tube,
  halfSphere,
  paraboloid,
  roof,
  polygon,
  star,
  heart,
  roundRoof,
  icosahedron,
  gear,
  arrow,
  screw,
  nut,
  spring,
  thread,
  threadedHole,
  text,
  mesh,
}

// Display order for the shape library.
export const SHAPE_LIST: ShapeDef[] = [
  box,
  cylinder,
  sphere,
  cone,
  torus,
  wedge,
  pyramid,
  tube,
  halfSphere,
  paraboloid,
  roof,
  polygon,
  star,
  heart,
  roundRoof,
  icosahedron,
  gear,
  arrow,
  screw,
  nut,
  spring,
  thread,
  threadedHole,
  text,
]
