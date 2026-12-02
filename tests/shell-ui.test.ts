import { describe, it, expect } from 'vitest'
import { computingChipLabel, docHasShell } from '../src/geometry/shellUi'
import { repairToastMessage, repairBatchMessage, STEP_SHELL_WARNING } from '../src/ui/panels/toastHelpers'
import { emptyDoc } from '../src/model/types'
import type { Doc, ShapeNode, GroupNode } from '../src/model/types'

describe('computingChipLabel', () => {
  it('hidden when nothing is pending', () => {
    expect(computingChipLabel(0, 0)).toBe('')
  })
  it('shell only', () => {
    expect(computingChipLabel(1, 0)).toBe('Computing shell…')
    expect(computingChipLabel(3, 0)).toBe('Computing shell…')
  })
  it('fillets only', () => {
    expect(computingChipLabel(0, 2)).toBe('Computing fillets…')
  })
  it('both pending merge into one label', () => {
    expect(computingChipLabel(1, 1)).toBe('Computing shell + fillets…')
  })
})

describe('docHasShell', () => {
  const shape = (id: string, shell?: { thickness: number; open: 'none' | 'top' | 'bottom' }): ShapeNode => ({
    id,
    name: id,
    parentId: null,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
    color: '#000',
    hole: false,
    hidden: false,
    locked: false,
    type: 'shape',
    kind: 'box',
    size: [10, 10, 10],
    params: {},
    ...(shell ? { shell } : {}),
  })
  const group = (id: string, children: string[]): GroupNode => ({
    id,
    name: id,
    parentId: null,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
    color: '#000',
    hole: false,
    hidden: false,
    locked: false,
    type: 'group',
    children,
  })

  const mkDoc = (nodes: Record<string, unknown>, rootOrder: string[]): Doc =>
    ({ ...emptyDoc(), nodes: nodes as any, rootOrder } as Doc)

  it('false for an empty doc', () => {
    expect(docHasShell(emptyDoc(), ['nope'])).toBe(false)
  })
  it('true when the node itself is shelled', () => {
    const doc = mkDoc({ a: shape('a', { thickness: 2, open: 'none' }) }, ['a'])
    expect(docHasShell(doc, ['a'])).toBe(true)
  })
  it('false when the node is not shelled', () => {
    const doc = mkDoc({ a: shape('a') }, ['a'])
    expect(docHasShell(doc, ['a'])).toBe(false)
  })
  it('true when a descendant inside a group is shelled', () => {
    const doc = mkDoc({
      g: group('g', ['a', 'b']),
      a: shape('a'),
      b: shape('b', { thickness: 1, open: 'top' }),
    }, ['g'])
    expect(docHasShell(doc, ['g'])).toBe(true)
  })
  it('checks every requested id', () => {
    const doc = mkDoc({
      a: shape('a'),
      b: shape('b', { thickness: 1, open: 'none' }),
    }, ['a', 'b'])
    expect(docHasShell(doc, ['a'])).toBe(false)
    expect(docHasShell(doc, ['a', 'b'])).toBe(true)
  })
})

describe('repair toast messages', () => {
  it('weld keeps the "welded seams" wording', () => {
    expect(repairToastMessage('Cube', 'weld')).toBe(
      '"Cube" had mesh errors and was repaired (welded seams)',
    )
  })
  it('hole fill says patched holes', () => {
    expect(repairToastMessage('Cube', 'fill')).toBe('"Cube" had mesh errors and was repaired (patched holes)')
  })
  it('voxel remesh warns about softened detail', () => {
    expect(repairToastMessage('Cube', 'voxel')).toBe(
      '"Cube" had mesh errors and was repaired (rebuilt — fine detail may be softened)',
    )
  })

  it('batch: empty → empty string', () => {
    expect(repairBatchMessage([])).toBe('')
  })
  it('batch: up to 3 names joined with "; "', () => {
    expect(repairBatchMessage(['A', 'B', 'C'])).toBe('A; B; C')
  })
  it('batch: more than 3 collapses to "+N more"', () => {
    expect(repairBatchMessage(['A', 'B', 'C', 'D', 'E'])).toBe('A; B; C (+2 more)')
  })
})

describe('STEP shell warning', () => {
  it('mentions STEP, solid export and the STL/3MF alternative', () => {
    expect(STEP_SHELL_WARNING).toContain("STEP export doesn't include shells yet")
    expect(STEP_SHELL_WARNING).toContain('solid')
    expect(STEP_SHELL_WARNING).toContain('STL or 3MF')
  })
})
