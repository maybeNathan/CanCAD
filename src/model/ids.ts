// BoolForge v2 id generation.

export function newId(prefix = 'n'): string {
  return prefix + Math.random().toString(36).slice(2, 10)
}
