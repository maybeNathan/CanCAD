// CanCAD — pure helpers shared by the UI: the viewport's computing chip and
// the STEP-export shell warning.
import type { Doc, DocNode } from '../model/types'

/** Label for the viewport's bottom-left busy chip from the two pending counters
 *  (shell worker + B-rep fillet worker). Empty string = chip hidden. */
export function computingChipLabel(shellPending: number, filletPending: number): string {
  const shell = shellPending > 0
  const fillet = filletPending > 0
  if (shell && fillet) return 'Computing shell + fillets…'
  if (shell) return 'Computing shell…'
  if (fillet) return 'Computing fillets…'
  return ''
}

/** True when `node` (or any descendant) carries a shell spec. Used to warn that
 *  STEP export writes parts as solid. */
export function docHasShell(doc: Doc, ids: string[]): boolean {
  const seen = new Set<string>()
  const walk = (id: string): boolean => {
    if (seen.has(id)) return false
    seen.add(id)
    const n: DocNode | undefined = doc.nodes[id]
    if (!n) return false
    if (n.shell && n.shell.thickness > 0) return true
    if (n.type === 'group' && n.blend && n.blend.radius > 0) return true // organic join is mesh-only too
    if (n.type === 'group') {
      for (const cid of n.children) if (walk(cid)) return true
    }
    return false
  }
  for (const id of ids) if (walk(id)) return true
  return false
}
