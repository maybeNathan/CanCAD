// BoolForge — flat isometric-ish SVG icons for each ShapeKind.
// Each icon is a 56×56 SVG with a simple geometric representation.

import type { ShapeKind } from '../../model/types'

const W = 56
const H = 56

function svg(attrs: Record<string, string>, ...children: string[]): string {
  const parts = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="56" height="56"']
  for (const [k, v] of Object.entries(attrs)) {
    parts.push(`${k}="${v}"`)
  }
  parts.push('>')
  parts.push(...children)
  parts.push('</svg>')
  return parts.join('')
}

// Common isometric-style face colors (lighter top, darker sides)
const topFace = 'fill="COLOR"'
const leftFace = 'fill="COLOR_DARK"'
const rightFace = 'fill="COLOR_DARKER"'
const stroke = 'stroke="COLOR_STROKE" stroke-width="1.2" stroke-linejoin="round"'

function faces(color: string, colorDark: string, colorDarker: string, colorStroke: string): string {
  return `
    <!-- top face -->
    <polygon points="28,12 46,22 28,32 10,22" ${topFace.replace('COLOR', color)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <!-- left face -->
    <polygon points="10,22 28,32 28,48 10,38" ${leftFace.replace('COLOR_DARK', colorDark)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <!-- right face -->
    <polygon points="28,32 46,22 46,38 28,48" ${rightFace.replace('COLOR_DARKER', colorDarker)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
  `
}

function cylinderIcon(color: string, colorDark: string, colorDarker: string, colorStroke: string): string {
  return svg({}, `
    <!-- top ellipse -->
    <ellipse cx="28" cy="16" rx="16" ry="6" ${topFace.replace('COLOR', color)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <!-- body -->
    <path d="M12,16 L12,40 A16,6 0 0,0 44,40 L44,16" ${leftFace.replace('COLOR_DARK', colorDark)} ${stroke.replace('COLOR_STROKE', colorStroke)} fill="none" />
    <ellipse cx="28" cy="40" rx="16" ry="6" ${rightFace.replace('COLOR_DARKER', colorDarker)} ${stroke.replace('COLOR_STROKE', colorStroke)} fill="none" />
    <line x1="12" y1="16" x2="12" y2="40" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <line x1="44" y1="16" x2="44" y2="40" ${stroke.replace('COLOR_STROKE', colorStroke)} />
  `)
}

function sphereIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <circle cx="28" cy="28" r="16" ${topFace.replace('COLOR', color)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <ellipse cx="28" cy="28" rx="16" ry="6" fill="none" stroke="${colorDark}" stroke-width="0.8" />
    <ellipse cx="28" cy="28" rx="6" ry="16" fill="none" stroke="${colorDark}" stroke-width="0.8" />
  `)
}

function coneIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <ellipse cx="28" cy="40" rx="16" ry="6" ${topFace.replace('COLOR', color)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <line x1="28" y1="14" x2="12" y2="40" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <line x1="28" y1="14" x2="44" y2="40" ${stroke.replace('COLOR_STROKE', colorStroke)} />
  `)
}

function torusIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <ellipse cx="28" cy="28" rx="18" ry="12" fill="none" stroke="${color}" stroke-width="8" />
    <ellipse cx="28" cy="28" rx="18" ry="12" fill="none" stroke="${colorDark}" stroke-width="8" stroke-dasharray="2 12" />
    <ellipse cx="28" cy="28" rx="18" ry="12" fill="none" stroke="${colorStroke}" stroke-width="1.2" />
  `)
}

function wedgeIcon(color: string, colorDark: string, colorDarker: string, colorStroke: string): string {
  return svg({}, `
    <polygon points="10,38 28,48 28,32 10,22" ${leftFace.replace('COLOR_DARK', colorDark)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <polygon points="28,32 46,22 46,38 28,48" ${rightFace.replace('COLOR_DARKER', colorDarker)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <polygon points="28,12 46,22 28,32 10,22" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />
  `)
}

function pyramidIcon(color: string, colorDark: string, colorDarker: string, colorStroke: string): string {
  return svg({}, `
    <polygon points="28,10 46,38 28,48 10,38" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <line x1="28" y1="10" x2="28" y2="48" stroke="${colorDark}" stroke-width="1" />
    <polygon points="28,10 10,38 28,48" fill="${colorDarker}" stroke="${colorStroke}" stroke-width="1.2" />
  `)
}

function tubeIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <ellipse cx="28" cy="14" rx="12" ry="5" fill="none" stroke="${color}" stroke-width="3" />
    <ellipse cx="28" cy="42" rx="12" ry="5" fill="none" stroke="${color}" stroke-width="3" />
    <line x1="16" y1="14" x2="16" y2="42" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <line x1="40" y1="14" x2="40" y2="42" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <ellipse cx="28" cy="14" rx="12" ry="5" fill="none" stroke="${colorStroke}" stroke-width="1.2" />
    <ellipse cx="28" cy="42" rx="12" ry="5" fill="none" stroke="${colorStroke}" stroke-width="1.2" />
  `)
}

function halfSphereIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <path d="M12,36 A16,16 0 0,1 44,36 Z" ${topFace.replace('COLOR', color)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <ellipse cx="28" cy="36" rx="16" ry="5" fill="none" stroke="${colorStroke}" stroke-width="1.2" />
  `)
}

function paraboloidIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <path d="M28,10 Q16,26 12,40 A16,5 0 0,0 44,40 Q40,26 28,10 Z" ${topFace.replace('COLOR', color)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <ellipse cx="28" cy="40" rx="16" ry="5" fill="none" stroke="${colorStroke}" stroke-width="1.2" />
  `)
}

function roofIcon(color: string, colorDark: string, colorDarker: string, colorStroke: string): string {
  return svg({}, `
    <polygon points="10,38 28,12 46,38" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <polygon points="10,38 28,12 28,48 10,38" fill="${colorDark}" stroke="${colorStroke}" stroke-width="1.2" />
    <line x1="28" y1="12" x2="28" y2="48" stroke="${colorStroke}" stroke-width="1.2" />
  `)
}

function polygonIcon(color: string, colorDark: string, colorStroke: string): string {
  // Hexagonal prism
  const pts = []
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 6
    pts.push(`${28 + 14 * Math.cos(a)},${22 + 5 * Math.sin(a)}`)
  }
  const ptsB = []
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 6
    ptsB.push(`${28 + 14 * Math.cos(a)},${38 + 5 * Math.sin(a)}`)
  }
  return svg({}, `
    <polygon points="${pts.join(' ')}" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <polygon points="${pts.join(' ')} ${ptsB.reverse().join(' ')}" fill="${colorDark}" stroke="${colorStroke}" stroke-width="1.2" />
  `)
}

function starIcon(color: string, colorDark: string, colorStroke: string): string {
  // Star prism: top face is a star shape
  const outerR = 14, innerR = 6
  const topPts: string[] = []
  const botPts: string[] = []
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR
    const a = (Math.PI / 5) * i - Math.PI / 2
    topPts.push(`${28 + r * Math.cos(a)},${18 + r * Math.sin(a)}`)
    botPts.push(`${28 + r * Math.cos(a)},${38 + r * Math.sin(a)}`)
  }
  return svg({}, `
    <polygon points="${topPts.join(' ')}" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <polygon points="${topPts.join(' ')} ${botPts.reverse().join(' ')}" fill="${colorDark}" stroke="${colorStroke}" stroke-width="1.2" />
  `)
}

function heartIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <path d="M28,42 Q10,30 10,20 Q10,12 18,12 Q24,12 28,18 Q32,12 38,12 Q46,12 46,20 Q46,30 28,42 Z" ${topFace.replace('COLOR', color)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
  `)
}

function roundRoofIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <path d="M10,38 Q10,22 28,12 Q46,22 46,38" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <rect x="10" y="38" width="36" height="10" fill="${colorDark}" stroke="${colorStroke}" stroke-width="1.2" />
    <line x1="28" y1="12" x2="28" y2="38" stroke="${colorStroke}" stroke-width="1.2" />
  `)
}

function icosahedronIcon(color: string, colorDark: string, colorStroke: string): string {
  // Simplified icosahedron: pentagon-based wireframe
  const pts: string[] = []
  for (let i = 0; i < 5; i++) {
    const a = (2 * Math.PI / 5) * i - Math.PI / 2
    pts.push(`${28 + 14 * Math.cos(a)},${28 + 14 * Math.sin(a)}`)
  }
  const innerPts: string[] = []
  for (let i = 0; i < 5; i++) {
    const a = (2 * Math.PI / 5) * i - Math.PI / 2 + Math.PI / 5
    innerPts.push(`${28 + 7 * Math.cos(a)},${28 + 7 * Math.sin(a)}`)
  }
  let lines = `<polygon points="${pts.join(' ')}" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />`
  for (let i = 0; i < 5; i++) {
    lines += `<line x1="${pts[i]}" x2="${innerPts[i]}" stroke="${colorStroke}" stroke-width="0.8" />`
    lines += `<line x1="${pts[i]}" x2="${innerPts[(i + 1) % 5]}" stroke="${colorStroke}" stroke-width="0.8" />`
  }
  return svg({}, lines)
}

function gearIcon(color: string, colorDark: string, colorStroke: string): string {
  // Gear: circle with teeth
  const teeth = 8
  let paths = ''
  for (let i = 0; i < teeth; i++) {
    const a = (2 * Math.PI / teeth) * i
    const x1 = 28 + 10 * Math.cos(a)
    const y1 = 28 + 10 * Math.sin(a)
    const x2 = 28 + 15 * Math.cos(a - 0.15)
    const y2 = 28 + 15 * Math.sin(a - 0.15)
    const x3 = 28 + 15 * Math.cos(a + 0.15)
    const y3 = 28 + 15 * Math.sin(a + 0.15)
    paths += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="4" stroke-linecap="round" />`
    paths += `<line x1="${x1}" y1="${y1}" x2="${x3}" y2="${y3}" stroke="${color}" stroke-width="4" stroke-linecap="round" />`
  }
  return svg({}, `
    <circle cx="28" cy="28" r="10" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <circle cx="28" cy="28" r="4" fill="none" stroke="${colorStroke}" stroke-width="1.2" />
    ${paths}
  `)
}

function arrowIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <polygon points="14,36 14,24 24,24 24,14 38,28 24,42 24,32 14,32" ${topFace.replace('COLOR', color)} ${stroke.replace('COLOR_STROKE', colorStroke)} />
  `)
}

function textIcon(color: string, colorDark: string, colorStroke: string): string {
  return svg({}, `
    <rect x="10" y="14" width="36" height="28" rx="3" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />
    <text x="28" y="34" text-anchor="middle" font-size="14" font-weight="bold" fill="${colorDark}" font-family="system-ui">${'A'}</text>
  `)
}

function meshIcon(color: string, colorDark: string, colorStroke: string): string {
  // Wireframe cube
  const f = [16,16, 36,16, 36,36, 16,36] // front
  const b = [22,10, 42,10, 42,30, 22,30] // back
  let lines = `<polygon points="${f.join(' ')}" fill="${color}" ${stroke.replace('COLOR_STROKE', colorStroke)} />`
  lines += `<polygon points="${b.join(' ')}" fill="${colorDark}" stroke="${colorStroke}" stroke-width="1.2" />`
  for (let i = 0; i < 4; i++) {
    lines += `<line x1="${f[i*2]}" y1="${f[i*2+1]}" x2="${b[i*2]}" y2="${b[i*2+1]}" stroke="${colorStroke}" stroke-width="0.8" />`
  }
  return svg({}, lines)
}

const ICONS: Record<ShapeKind, (color: string) => string> = {
  box: (c) => {
    const d = shade(c, -30), dd = shade(c, -60), s = shade(c, 10)
    return faces(c, d, dd, s)
  },
  cylinder: (c) => {
    const d = shade(c, -30), dd = shade(c, -60), s = shade(c, 10)
    return cylinderIcon(c, d, dd, s)
  },
  sphere: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return sphereIcon(c, d, s)
  },
  cone: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return coneIcon(c, d, s)
  },
  torus: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return torusIcon(c, d, s)
  },
  wedge: (c) => {
    const d = shade(c, -30), dd = shade(c, -60), s = shade(c, 10)
    return wedgeIcon(c, d, dd, s)
  },
  pyramid: (c) => {
    const d = shade(c, -30), dd = shade(c, -60), s = shade(c, 10)
    return pyramidIcon(c, d, dd, s)
  },
  tube: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return tubeIcon(c, d, s)
  },
  halfSphere: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return halfSphereIcon(c, d, s)
  },
  paraboloid: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return paraboloidIcon(c, d, s)
  },
  roof: (c) => {
    const d = shade(c, -30), dd = shade(c, -60), s = shade(c, 10)
    return roofIcon(c, d, dd, s)
  },
  polygon: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return polygonIcon(c, d, s)
  },
  star: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return starIcon(c, d, s)
  },
  heart: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return heartIcon(c, d, s)
  },
  roundRoof: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return roundRoofIcon(c, d, s)
  },
  icosahedron: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return icosahedronIcon(c, d, s)
  },
  gear: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return gearIcon(c, d, s)
  },
  arrow: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return arrowIcon(c, d, s)
  },
  text: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return textIcon(c, d, s)
  },
  mesh: (c) => {
    const d = shade(c, -30), s = shade(c, 10)
    return meshIcon(c, d, s)
  },
}

// Simple hex shade helper
function shade(hex: string, amount: number): string {
  hex = hex.replace('#', '')
  const r = Math.max(0, Math.min(255, parseInt(hex.slice(0, 2), 16) + amount))
  const g = Math.max(0, Math.min(255, parseInt(hex.slice(2, 4), 16) + amount))
  const b = Math.max(0, Math.min(255, parseInt(hex.slice(4, 6), 16) + amount))
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

export function shapeIcon(kind: ShapeKind, color: string): string {
  const icon = ICONS[kind]
  if (!icon) return ''
  return icon(color)
}
