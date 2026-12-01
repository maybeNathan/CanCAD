// BoolForge — browser-only IO helpers.
// These are not tested in node (they rely on DOM APIs).

/**
 * Trigger a browser download for the given data.
 * `data` can be a Blob, ArrayBuffer, string, or BlobPart.
 */
export function downloadBlob(
  data: BlobPart,
  filename: string,
  mime: string,
): void {
  const blob = new Blob([data], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/**
 * Open a file picker dialog and return the selected File, or null if
 * the user cancelled. `accept` follows the HTML input accept attribute
 * format (e.g. '.stl,.3mf' or 'application/x-stl').
 */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.style.display = 'none'

    const onChange = () => {
      input.removeEventListener('change', onChange)
      document.body.removeChild(input)
      resolve(input.files?.[0] ?? null)
    }

    input.addEventListener('change', onChange)

    // Also handle cancellation (clicking outside / pressing Escape).
    const onCancel = () => {
      // Timeout to avoid race with the change event.
      setTimeout(() => {
        input.removeEventListener('change', onChange)
        document.removeEventListener('cancel', onCancel)
        if (document.body.contains(input)) {
          document.body.removeChild(input)
        }
        resolve(null)
      }, 100)
    }
    document.addEventListener('cancel', onCancel, { once: true })

    document.body.appendChild(input)
    input.click()
  })
}
