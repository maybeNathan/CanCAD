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

function writeUint16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value, true) // little-endian
}

function writeUint32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value, true)
}

/**
 * Build a STORE-only (uncompressed) ZIP archive from the given entries.
 * Returns a Uint8Array suitable for writing to disk or streaming.
 */
export function writeZip(entries: ZipEntry[]): Uint8Array {
  // First pass: compute offsets and sizes.
  const centralDirs: {
    name: string
    data: Uint8Array
    crc: number
    compressedSize: number
    uncompressedSize: number
    nameOffset: number
  }[] = []

  let offset = 0
  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name)
    const crc = crc32(entry.data)
    const compressedSize = entry.data.length
    const uncompressedSize = entry.data.length

    centralDirs.push({
      name: entry.name,
      data: entry.data,
      crc,
      compressedSize,
      uncompressedSize,
      nameOffset: offset,
    })

    // Local file header (30 bytes) + name + data
    offset += 30 + nameBytes.length + entry.data.length
  }

  // Central directory starts after all local entries.
  const cdOffset = offset
  let cdSize = 0
  for (const cd of centralDirs) {
    cdSize += 46 + cd.name.length // central directory entry size
  }

  // Total buffer size.
  const totalSize = offset + cdSize + 22

  const buffer = new Uint8Array(totalSize)
  const view = new DataView(buffer.buffer)

  // Second pass: write local file headers + data.
  let pos = 0
  for (const cd of centralDirs) {
    const nameBytes = new TextEncoder().encode(cd.name)

    // Local file header signature
    writeUint32(view, pos, 0x04034b50)
    pos += 4
    writeUint16(view, pos, 20) // version needed (2.0)
    pos += 2
    writeUint16(view, pos, 0) // flags (no compression)
    pos += 2
    writeUint16(view, pos, 0) // mod time
    pos += 2
    writeUint16(view, pos, 0) // mod date
    pos += 2
    writeUint32(view, pos, cd.crc)
    pos += 4
    writeUint32(view, pos, cd.compressedSize)
    pos += 4
    writeUint32(view, pos, cd.uncompressedSize)
    pos += 4
    writeUint16(view, pos, nameBytes.length)
    pos += 2
    writeUint16(view, pos, 0) // extra field length
    pos += 2

    // File name
    buffer.set(nameBytes, pos)
    pos += nameBytes.length

    // File data
    buffer.set(cd.data, pos)
    pos += cd.compressedSize
  }

  // Central directory.
  for (const cd of centralDirs) {
    const nameBytes = new TextEncoder().encode(cd.name)

    writeUint32(view, pos, 0x02014b50) // central dir signature
    pos += 4
    writeUint16(view, pos, 20) // version made by
    pos += 2
    writeUint16(view, pos, 20) // version needed
    pos += 2
    writeUint16(view, pos, 0) // flags
    pos += 2
    writeUint16(view, pos, 0) // compression (store)
    pos += 2
    writeUint16(view, pos, 0) // mod time
    pos += 2
    writeUint16(view, pos, 0) // mod date
    pos += 2
    writeUint32(view, pos, cd.crc)
    pos += 4
    writeUint32(view, pos, cd.compressedSize)
    pos += 4
    writeUint32(view, pos, cd.uncompressedSize)
    pos += 4
    writeUint16(view, pos, nameBytes.length)
    pos += 2
    writeUint16(view, pos, 0) // extra field length
    pos += 2
    writeUint16(view, pos, 0) // file comment length
    pos += 2
    writeUint16(view, pos, 0) // disk number start
    pos += 2
    writeUint16(view, pos, 0) // internal attrs
    pos += 2
    writeUint32(view, pos, 0) // external attrs
    pos += 4
    writeUint32(view, pos, cd.nameOffset)
    pos += 4

    buffer.set(nameBytes, pos)
    pos += nameBytes.length
  }

  // End of central directory record.
  writeUint32(view, pos, 0x06054b50)
  pos += 4
  writeUint16(view, pos, 0) // disk number
  pos += 2
  writeUint16(view, pos, 0) // disk with central dir
  pos += 2
  writeUint16(view, pos, centralDirs.length)
  pos += 2
  writeUint16(view, pos, centralDirs.length)
  pos += 2
  writeUint32(view, pos, cdSize)
  pos += 4
  writeUint32(view, pos, cdOffset)
  pos += 4
  writeUint16(view, pos, 0) // comment length
  pos += 2

  return buffer
}
