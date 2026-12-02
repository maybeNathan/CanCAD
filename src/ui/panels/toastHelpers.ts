// BoolForge — pure message builders for import/export toasts (unit-tested in
// tests/shell-ui.test.ts; kept out of the component files so they stay testable
// without a DOM).

import type { RepairMethod } from '../../geometry/meshRepair'

/** Message for the STL-repair toast shown after importing broken meshes. */
export function repairToastMessage(name: string, method: RepairMethod): string {
  const how = method === 'weld' ? 'welded seams' : method === 'fill' ? 'patched holes' : 'rebuilt — fine detail may be softened'
  return `"${name}" had mesh errors and was repaired (${how})`
}

/** One toast per import batch: up to 3 names, then "+N more". */
export function repairBatchMessage(messages: string[]): string {
  if (messages.length === 0) return ''
  const shown = messages.slice(0, 3)
  const extra = messages.length - shown.length
  return extra > 0 ? `${shown.join('; ')} (+${extra} more)` : shown.join('; ')
}

/** Info toast shown before a STEP export that includes shelled parts. */
export const STEP_SHELL_WARNING =
  'STEP export doesn\'t include shells yet — shelled parts are exported solid. Use STL or 3MF to keep the hollow.'
