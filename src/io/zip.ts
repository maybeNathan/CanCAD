// BoolForge — minimal STORE-only ZIP writer (no compression, no deps).
// Produces a valid .zip / .3mf by concatenating local-file headers, file
// data, a central-directory record for each file, an end-central-directory
// record, and (optionally) a ZIP64 end locator.
//
// CRC32 uses a pre-computed 256-entry table. The polynomial is the standard
// CRC-32 (0xEDB88320 reflected).

// ── CRC32 ───────────────────────────────────────────────────────────────────

const CRC_TABLE: number[] = (() => {
  const table: number[] = new Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

// ── ZIP builder ─────────────────────────────────────────────────────────────

interface ZipEntry {
  name: string
  data: Uint8Array
}

/**
 * Build a STORE-only (uncompressed) ZIP archive (APPNOTE 6.3: 30-byte local headers,
 * 46-byte central directory records, 22-byte end record). Returns the archive bytes.
 */
export function writeZip(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder()
  const files = entries.map((e) => ({ name: enc.encode(e.name), data: e.data, crc: crc32(e.data) }))
  const localSize = files.reduce((n, f) => n + 30 + f.name.length + f.data.length, 0)
  const centralSize = files.reduce((n, f) => n + 46 + f.name.length, 0)
  const out = new Uint8Array(localSize + centralSize + 22)
  const v = new DataView(out.buffer)
  const offsets: number[] = []
  let p = 0
  for (const f of files) {
    offsets.push(p)
    v.setUint32(p, 0x04034b50, true) // local file header signature
    v.setUint16(p + 4, 20, true) // version needed
    v.setUint16(p + 6, 0x0800, true) // flags: UTF-8 names
    v.setUint16(p + 8, 0, true) // method: store
    v.setUint16(p + 10, 0, true) // mod time
    v.setUint16(p + 12, 0x21, true) // mod date (1980-01-01)
    v.setUint32(p + 14, f.crc, true)
    v.setUint32(p + 18, f.data.length, true) // compressed size
    v.setUint32(p + 22, f.data.length, true) // uncompressed size
    v.setUint16(p + 26, f.name.length, true)
    v.setUint16(p + 28, 0, true) // extra length
    out.set(f.name, p + 30)
    out.set(f.data, p + 30 + f.name.length)
    p += 30 + f.name.length + f.data.length
  }
  const cdStart = p
  files.forEach((f, i) => {
    v.setUint32(p, 0x02014b50, true) // central directory signature
    v.setUint16(p + 4, 20, true) // version made by
    v.setUint16(p + 6, 20, true) // version needed
    v.setUint16(p + 8, 0x0800, true) // flags
    v.setUint16(p + 10, 0, true) // method
    v.setUint16(p + 12, 0, true) // time
    v.setUint16(p + 14, 0x21, true) // date
    v.setUint32(p + 16, f.crc, true)
    v.setUint32(p + 20, f.data.length, true)
    v.setUint32(p + 24, f.data.length, true)
    v.setUint16(p + 28, f.name.length, true)
    v.setUint16(p + 30, 0, true) // extra
    v.setUint16(p + 32, 0, true) // comment
    v.setUint16(p + 34, 0, true) // disk number
    v.setUint16(p + 36, 0, true) // internal attrs
    v.setUint32(p + 38, 0, true) // external attrs
    v.setUint32(p + 42, offsets[i], true) // local header offset
    out.set(f.name, p + 46)
    p += 46 + f.name.length
  })
  v.setUint32(p, 0x06054b50, true) // end of central directory
  v.setUint16(p + 4, 0, true)
  v.setUint16(p + 6, 0, true)
  v.setUint16(p + 8, files.length, true)
  v.setUint16(p + 10, files.length, true)
  v.setUint32(p + 12, p - cdStart, true) // central directory size
  v.setUint32(p + 16, cdStart, true) // central directory offset
  v.setUint16(p + 20, 0, true) // comment length
  return out
}
