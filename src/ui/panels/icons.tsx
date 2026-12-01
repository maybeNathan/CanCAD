// BoolForge — flat isometric-ish SVG icons for each ShapeKind.
// Each icon is a 56×56 SVG with a simple geometric representation.

import type { ShapeKind } from '../../model/types'

const strokeW = 1.2

// Simple hex shade helper
function shade(hex: string, amount: number): string {
  hex = hex.replace('#', '')
  const r = Math.max(0, Math.min(255, parseInt(hex.slice(0, 2), 16) + amount))
  const g = Math.max(0, Math.min(255, parseInt(hex.slice(2, 4), 16) + amount))
  const b = Math.max(0, Math.min(255, parseInt(hex.slice(4, 6), 16) + amount))
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

function faces(color: string, colorDark: string, colorDarker: string, colorStroke: string): React.ReactNode {
  return (
    <>
      {/* top face */}
      <polygon points="28,12 46,22 28,32 10,22" fill={color} stroke={colorStroke} stroke-width={strokeW} stroke-linejoin="round" />
      {/* left face */}
      <polygon points="10,22 28,32 28,48 10,38" fill={colorDark} stroke={colorStroke} stroke-width={strokeW} stroke-linejoin="round" />
      {/* right face */}
      <polygon points="28,32 46,22 46,38 28,48" fill={colorDarker} stroke={colorStroke} stroke-width={strokeW} stroke-linejoin="round" />
    </>
  )
}

function cylinderIcon(color: string, colorDark: string, colorDarker: string, colorStroke: string): React.ReactNode {
  return (
    <>
      {/* top ellipse */}
      <ellipse cx="28" cy="16" rx="16" ry="6" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      {/* body */}
      <path d="M12,16 L12,40 A16,6 0 0,0 44,40 L44,16" fill="none" stroke={colorDark} stroke-width={strokeW} />
      <ellipse cx="28" cy="40" rx="16" ry="6" fill="none" stroke={colorDarker} stroke-width={strokeW} />
      <line x1={12} y1={16} x2={12} y2={40} stroke={colorStroke} stroke-width={strokeW} />
      <line x1={44} y1={16} x2={44} y2={40} stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function sphereIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <circle cx="28" cy="28" r="16" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <ellipse cx="28" cy="28" rx="16" ry="6" fill="none" stroke={colorDark} stroke-width="0.8" />
      <ellipse cx="28" cy="28" rx="6" ry="16" fill="none" stroke={colorDark} stroke-width="0.8" />
    </>
  )
}

function coneIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <ellipse cx="28" cy="40" rx="16" ry="6" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <line x1={28} y1={14} x2={12} y2={40} stroke={colorStroke} stroke-width={strokeW} />
      <line x1={28} y1={14} x2={44} y2={40} stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function torusIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <ellipse cx="28" cy="28" rx="18" ry="12" fill="none" stroke={color} stroke-width="8" />
      <ellipse cx="28" cy="28" rx="18" ry="12" fill="none" stroke={colorDark} stroke-width="8" stroke-dasharray="2 12" />
      <ellipse cx="28" cy="28" rx="18" ry="12" fill="none" stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function wedgeIcon(color: string, colorDark: string, colorDarker: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <polygon points="10,38 28,48 28,32 10,22" fill={colorDark} stroke={colorStroke} stroke-width={strokeW} />
      <polygon points="28,32 46,22 46,38 28,48" fill={colorDarker} stroke={colorStroke} stroke-width={strokeW} />
      <polygon points="28,12 46,22 28,32 10,22" fill={color} stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function pyramidIcon(color: string, colorDark: string, colorDarker: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <polygon points="28,10 46,38 28,48 10,38" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <line x1={28} y1={10} x2={28} y2={48} stroke={colorDark} stroke-width="1" />
      <polygon points="28,10 10,38 28,48" fill={colorDarker} stroke={colorStroke} stroke-width="1.2" />
    </>
  )
}

function tubeIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <ellipse cx="28" cy="14" rx="12" ry="5" fill="none" stroke={color} stroke-width="3" />
      <ellipse cx="28" cy="42" rx="12" ry="5" fill="none" stroke={color} stroke-width="3" />
      <line x1={16} y1={14} x2={16} y2={42} stroke={colorStroke} stroke-width={strokeW} />
      <line x1={40} y1={14} x2={40} y2={42} stroke={colorStroke} stroke-width={strokeW} />
      <ellipse cx="28" cy="14" rx="12" ry="5" fill="none" stroke={colorStroke} stroke-width={strokeW} />
      <ellipse cx="28" cy="42" rx="12" ry="5" fill="none" stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function halfSphereIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <path d="M12,36 A16,16 0 0,1 44,36 Z" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <ellipse cx="28" cy="36" rx="16" ry="5" fill="none" stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function paraboloidIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <path d="M28,10 Q16,26 12,40 A16,5 0 0,0 44,40 Q40,26 28,10 Z" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <ellipse cx="28" cy="40" rx="16" ry="5" fill="none" stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function roofIcon(color: string, colorDark: string, colorDarker: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <polygon points="10,38 28,12 46,38" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <polygon points="10,38 28,12 28,48 10,38" fill={colorDark} stroke={colorStroke} stroke-width={strokeW} />
      <line x1={28} y1={12} x2={28} y2={48} stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function polygonIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  // Hexagonal prism
  const pts: string[] = []
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 6
    pts.push(`${28 + 14 * Math.cos(a)},${22 + 5 * Math.sin(a)}`)
  }
  const ptsB: string[] = []
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 6
    ptsB.push(`${28 + 14 * Math.cos(a)},${38 + 5 * Math.sin(a)}`)
  }
  return (
    <>
      <polygon points={pts.join(' ')} fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <polygon points={[...pts, ...ptsB].join(' ')} fill={colorDark} stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function starIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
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
  return (
    <>
      <polygon points={topPts.join(' ')} fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <polygon points={[...topPts, ...botPts].join(' ')} fill={colorDark} stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function heartIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <path d="M28,42 Q10,30 10,20 Q10,12 18,12 Q24,12 28,18 Q32,12 38,12 Q46,12 46,20 Q46,30 28,42 Z" fill={color} stroke={colorStroke} stroke-width={strokeW} />
  )
}

function roundRoofIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <path d="M10,38 Q10,22 28,12 Q46,22 46,38" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <rect x="10" y="38" width="36" height="10" fill={colorDark} stroke={colorStroke} stroke-width={strokeW} />
      <line x1={28} y1={12} x2={28} y2={38} stroke={colorStroke} stroke-width={strokeW} />
    </>
  )
}

function icosahedronIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  // Simplified icosahedron: pentagon-based wireframe
  const ptsX: number[] = []
  const ptsY: number[] = []
  for (let i = 0; i < 5; i++) {
    const a = (2 * Math.PI / 5) * i - Math.PI / 2
    ptsX.push(28 + 14 * Math.cos(a))
    ptsY.push(28 + 14 * Math.sin(a))
  }
  const innerX: number[] = []
  const innerY: number[] = []
  for (let i = 0; i < 5; i++) {
    const a = (2 * Math.PI / 5) * i - Math.PI / 2 + Math.PI / 5
    innerX.push(28 + 7 * Math.cos(a))
    innerY.push(28 + 7 * Math.sin(a))
  }
  const ptsStr = ptsX.map((x, i) => `${x},${ptsY[i]}`).join(' ')
  const lines: React.ReactNode[] = [
    <polygon key="outer" points={ptsStr} fill={color} stroke={colorStroke} stroke-width={strokeW} />,
  ]
  for (let i = 0; i < 5; i++) {
    lines.push(
      <line key={`e1-${i}`} x1={ptsX[i]} y1={ptsY[i]} x2={innerX[i]} y2={innerY[i]} stroke={colorStroke} stroke-width="0.8" />,
      <line key={`e2-${i}`} x1={ptsX[i]} y1={ptsY[i]} x2={innerX[(i + 1) % 5]} y2={innerY[(i + 1) % 5]} stroke={colorStroke} stroke-width="0.8" />,
    )
  }
  return <>{lines}</>
}

function gearIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  // Gear: circle with teeth
  const teeth = 8
  const paths: React.ReactNode[] = []
  for (let i = 0; i < teeth; i++) {
    const a = (2 * Math.PI / teeth) * i
    const x1 = 28 + 10 * Math.cos(a)
    const y1 = 28 + 10 * Math.sin(a)
    const x2 = 28 + 15 * Math.cos(a - 0.15)
    const y2 = 28 + 15 * Math.sin(a - 0.15)
    const x3 = 28 + 15 * Math.cos(a + 0.15)
    const y3 = 28 + 15 * Math.sin(a + 0.15)
    paths.push(
      <line key={`t1-${i}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} stroke-width="4" stroke-linecap="round" />,
      <line key={`t2-${i}`} x1={x1} y1={y1} x2={x3} y2={y3} stroke={color} stroke-width="4" stroke-linecap="round" />,
    )
  }
  return (
    <>
      <circle cx="28" cy="28" r="10" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <circle cx="28" cy="28" r="4" fill="none" stroke={colorStroke} stroke-width={strokeW} />
      {paths}
    </>
  )
}

function arrowIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <polygon points="14,36 14,24 24,24 24,14 38,28 24,42 24,32 14,32" fill={color} stroke={colorStroke} stroke-width={strokeW} />
  )
}

function textIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  return (
    <>
      <rect x="10" y="14" width="36" height="28" rx="3" fill={color} stroke={colorStroke} stroke-width={strokeW} />
      <text x="28" y="34" textAnchor="middle" fontSize="14" fontWeight="bold" fill={colorDark} fontFamily="system-ui">A</text>
    </>
  )
}

function meshIcon(color: string, colorDark: string, colorStroke: string): React.ReactNode {
  // Wireframe cube
  const f = [
    { x: 16, y: 16 }, { x: 36, y: 16 },
    { x: 36, y: 36 }, { x: 16, y: 36 },
  ] // front
  const b = [
    { x: 22, y: 10 }, { x: 42, y: 10 },
    { x: 42, y: 30 }, { x: 22, y: 30 },
  ] // back
  const fStr = f.map(p => `${p.x},${p.y}`).join(' ')
  const bStr = b.map(p => `${p.x},${p.y}`).join(' ')
  const lines: React.ReactNode[] = [
    <polygon key="front" points={fStr} fill={color} stroke={colorStroke} stroke-width={strokeW} />,
    <polygon key="back" points={bStr} fill={colorDark} stroke={colorStroke} stroke-width={strokeW} />,
  ]
  for (let i = 0; i < 4; i++) {
    lines.push(
      <line key={`edge-${i}`} x1={f[i].x} y1={f[i].y} x2={b[i].x} y2={b[i].y} stroke={colorStroke} stroke-width="0.8" />,
    )
  }
  return <>{lines}</>
}

const ICONS: Record<ShapeKind, (color: string) => React.ReactNode> = {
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
  screw: (c) => {
    const d = shade(c, -30)
    return (
      <svg viewBox="0 0 56 56" width={56} height={56}>
        <polygon points="16,8 40,8 44,15 12,15" fill={c} stroke={d} strokeWidth={1.5} />
        <rect x={22} y={15} width={12} height={34} fill={c} stroke={d} strokeWidth={1.5} />
        {[19, 25, 31, 37, 43].map((y) => (
          <line key={y} x1={22} y1={y} x2={34} y2={y + 3} stroke={d} strokeWidth={1.5} />
        ))}
      </svg>
    )
  },
  nut: (c) => {
    const d = shade(c, -30)
    return (
      <svg viewBox="0 0 56 56" width={56} height={56}>
        <polygon points="28,8 45,18 45,38 28,48 11,38 11,18" fill={c} stroke={d} strokeWidth={1.5} />
        <circle cx={28} cy={28} r={8} fill="#ffffff" stroke={d} strokeWidth={1.5} />
      </svg>
    )
  },
  spring: (c) => {
    const d = shade(c, -30)
    return (
      <svg viewBox="0 0 56 56" width={56} height={56}>
        <path d="M14 46 C 42 44, 42 40, 14 38 C 42 36, 42 32, 14 30 C 42 28, 42 24, 14 22 C 42 20, 42 16, 14 14 C 42 12, 42 10, 28 9"
          fill="none" stroke={c} strokeWidth={4} strokeLinecap="round" />
        <path d="M14 46 C 42 44, 42 40, 14 38" fill="none" stroke={d} strokeWidth={1} />
      </svg>
    )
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

/** Renders the icon for a shape kind as a real React SVG element. */
export function ShapeIcon({ kind, color }: { kind: ShapeKind; color: string }): React.ReactElement {
  const draw = ICONS[kind]
  if (!draw) return <></>
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="56" height="56">
      {draw(color)}
    </svg>
  )
}
