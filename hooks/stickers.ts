// Context stickers: small gauges of how much of the context window is used, placed, sized, tilted and
// shown or hidden on a wallpaper in the editor, and saved with the wallpaper (its json), not in its picture.
//
// Every sticker fills with the share used and carries the figure, in the colour of how full it is (green,
// then amber past half, then red past 80%). Three are drawn here; the person can design more by chatting
// with Claude in the editor, which writes a template (see TEMPLATE_RULES) that `fromTemplate` fills in.
// They are drawn again as the context changes (register.tsx `refreshContext`).
//
// The stickers go into the same picture as the photo, so they share the app's limits with it: the editor
// gives the photo less room while stickers are on (`roomFor`).

import { layersOf, MAX_CHARS, MAX_TOTAL } from './pictures'
import { decodeRuns, encodeRuns } from './photo-sticker'

/** A sticker placed on a wallpaper. */
export type Sticker = {
  /** Unique on its wallpaper. */
  id: string
  /**
   * `context:<style>`, one of {@link STYLES}; `custom:<design id>`, one the person designed with Claude; or
   * `photo:<design id>`, a photo the person cut out.
   */
  art: string
  /** Centre, in fractions of the picture from its top-left. */
  x: number
  y: number
  /** The sticker's longer side, as a fraction of the picture's width. */
  size: number
  /** Tilt in degrees, clockwise. */
  tilt: number
  on: boolean
  /** How a photo sticker shows the share used (see {@link SHOWS}); `fill` when absent. */
  show?: string
}

/** A sticker's drawing in its own units: its size and the SVG inside it. */
export type Art = { w: number; h: number; body: string }

/**
 * A sticker the person made: a design written with Claude (`template`, see TEMPLATE_RULES), or a photo they
 * cut out (`photo`, one path of runs per colour, from photo-sticker.ts), `w` × `h` in its own units.
 */
export type Design = {
  id: string; name: string; w: number; h: number; template?: string; photo?: { hex: string; d: string }[]
  /** A photo's own look designed with Claude (a template placing this photo), shown as its `look` form. */
  look?: Drawn
  /** The pictures a design's drawing program made, for a template with `data-frames`, and that program. */
  frames?: Frames
  program?: string
}

/** A design written with Claude: its template and, with `data-frames`, its drawing program and its pictures. */
export type Drawn = { w: number; h: number; template: string; program?: string; frames?: Frames }

/** A drawing program's pictures, all one size, each shown from the share used `at` on. */
export type Frames = { w: number; h: number; list: { at: number; paths: { hex: string; d: string }[] }[] }

const n2 = (v: number): string => String(Math.round(v * 100) / 100)

/** The colour for a share used: green, amber past half, red past 80%. */
export function colourOf(used: number): string {
  return used <= 50 ? '#34c759' : used <= 80 ? '#ffb020' : '#ff453a'
}

// ---- the figure, in strokes ----

// digits and % in a 6 × 10 box, drawn as round-capped strokes
const DIGITS: Record<string, string> = {
  '0': 'M3 0C0.6 0 0 2.2 0 5s0.6 5 3 5 3-2.2 3-5-0.6-5-3-5z',
  '1': 'M1.2 1.8L3.4 0v10',
  '2': 'M0.3 2.2C0.8 0.6 1.8 0 3 0c1.8 0 3 1.1 3 2.6C6 5 0 6.6 0 10h6',
  '3': 'M0.4 1.2C1 0.4 1.9 0 3 0c1.7 0 2.9 1 2.9 2.4S4.6 4.8 2.6 4.8C4.8 4.8 6 6 6 7.4 6 9 4.6 10 2.9 10 1.6 10 0.6 9.4 0 8.6',
  '4': 'M4.6 10V0L0 7h6',
  '5': 'M5.6 0H1L0.5 4.6C1.2 4 2 3.8 3 3.8 4.8 3.8 6 5 6 6.8S4.6 10 2.8 10C1.6 10 0.6 9.4 0 8.6',
  '6': 'M5.2 0.6C4.6 0.2 3.9 0 3.2 0 1 0 0 2.4 0 5.6 0 8.4 1.2 10 3 10s3-1.4 3-3.2-1.2-3.1-3-3.1C1.4 3.7 0.3 4.8 0.1 6',
  '7': 'M0 0h6L2 10',
  '8': 'M3 4.7C1.4 4.7 0.4 3.8 0.4 2.4S1.4 0 3 0s2.6 1 2.6 2.4S4.6 4.7 3 4.7zm0 0c1.8 0 3 1 3 2.6S4.8 10 3 10 0 8.9 0 7.3s1.2-2.6 3-2.6z',
  '9': 'M0.8 9.4c0.6 0.4 1.3 0.6 2 0.6C5 10 6 7.6 6 4.4 6 1.6 4.8 0 3 0S0 1.4 0 3.2s1.2 3.1 3 3.1c1.6 0 2.7-1.1 2.9-2.3',
  '%': 'M0.6 10L5.4 0M1.4 0.2a1.2 1.2 0 1 0 0.01 0zM4.6 7.4a1.2 1.2 0 1 0 0.01 0z',
}

/**
 * The share used as text, in strokes, centred on (cx, cy).
 *
 * @param height - Height of the digits, in the drawing's units.
 */
export function figure(used: number, cx: number, cy: number, height: number, colour = '#ffffff'): string {
  const text = `${used}%`
  const k = height / 10
  const step = 8.4
  const w = (text.length - 1) * step + 6
  let d = ''
  ;[...text].forEach((ch, i) => { d += `<path transform="translate(${n2(i * step)} 0)" d="${DIGITS[ch] ?? ''}"/>` })
  return `<g transform="translate(${n2(cx - (w * k) / 2)} ${n2(cy - height / 2)}) scale(${n2(k)})" fill="none" stroke="${colour}" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">${d}</g>`
}

// ---- the three drawn here ----

const SHADE = 'fill="#000000" fill-opacity=".32"'
const LINE = 'fill="none" stroke="#ffffff" stroke-opacity=".9"'

// a battery: a dark glass body with a white outline, the bar filling from the left, the figure inside
function battery(u: number, c: string): Art {
  const fw = (104 * u) / 100
  return {
    w: 132, h: 60,
    body: `<rect x="3" y="3" width="116" height="54" rx="15" ${SHADE}/><rect x="3" y="3" width="116" height="54" rx="15" ${LINE} stroke-width="3"/>` +
      `<path d="M124 22c3 0 5 2 5 5v6c0 3-2 5-5 5z" fill="#ffffff" fill-opacity=".9"/>` +
      (fw > 0.5 ? `<rect x="9" y="9" width="${n2(fw)}" height="42" rx="${n2(Math.min(10, fw / 2))}" fill="${c}"/>` : '') +
      figure(u, 61, 30, 20),
  }
}

// a ring that closes as the context fills, the figure in the middle
function ring(u: number, c: string): Art {
  const r = 40, cx = 50, cy = 50
  const a = (Math.min(99.99, u) / 100) * Math.PI * 2
  const ex = cx + r * Math.sin(a), ey = cy - r * Math.cos(a)
  const arc = u > 0 ? `<path d="M${cx} ${cy - r}A${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${n2(ex)} ${n2(ey)}" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round"/>` : ''
  return {
    w: 100, h: 100,
    body: `<circle cx="${cx}" cy="${cy}" r="47" ${SHADE}/><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#ffffff" stroke-opacity=".22" stroke-width="10"/>` +
      arc + figure(u, cx, cy, 20),
  }
}

// a tall capsule that fills from the bottom, the figure under it
function capsule(u: number, c: string): Art {
  const top = 6, bottom = 104, ih = (bottom - top - 8) * (u / 100)
  return {
    w: 56, h: 134,
    body: `<rect x="6" y="${top}" width="44" height="${bottom - top}" rx="22" ${SHADE}/><rect x="6" y="${top}" width="44" height="${bottom - top}" rx="22" ${LINE} stroke-width="3"/>` +
      (ih > 0.5 ? `<rect x="11" y="${n2(bottom - 4 - ih)}" width="34" height="${n2(ih)}" rx="${n2(Math.min(17, ih / 2))}" fill="${c}"/>` : '') +
      `<rect x="0" y="110" width="56" height="23" rx="11.5" ${SHADE}/>` + figure(u, 28, 121.5, 13),
  }
}

// ---- photos the person cut out ----

/** The ways a photo sticker shows the share used, with the label the editor shows. */
export const SHOWS: Record<string, string> = { fill: 'Fill', bar: 'Bar', badge: 'Badge', look: 'Designed' }

// the colours of the part of a photo not yet filled: the same lightness, dark and grey
function greyOf(hex: string): string {
  const lum = (0.2126 * parseInt(hex.slice(0, 2), 16) + 0.7152 * parseInt(hex.slice(2, 4), 16) + 0.0722 * parseInt(hex.slice(4, 6), 16)) / 255
  const v = Math.round(28 + lum * 80).toString(16).padStart(2, '0')
  return v + v + v
}

/**
 * Which `data-tone` takes a photo colour: `light` for whites and pale greys (not a bright yellow or green),
 * `dark` for blacks and deep shadows, `other` for the rest (any tone leaves those as they are).
 */
export function toneOf(hex: string): 'light' | 'dark' | 'other' {
  const ch = (i: number) => parseInt(hex.slice(i, i + 2), 16)
  const lum = (0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4)) / 255
  const chroma = Math.max(ch(0), ch(2), ch(4)) - Math.min(ch(0), ch(2), ch(4))
  if (lum >= 0.68 && chroma <= 32) return 'light'
  if (lum <= 0.3) return 'dark'
  return 'other'
}

// a rough name for a colour, for the design chat, which cannot see the photo
function hueName(hex: string): string {
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b)
  if (hi - lo < 0.12) return hi > 0.7 ? 'white' : hi < 0.3 ? 'black' : 'grey'
  const d = hi - lo
  const hue = (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60
  const name = hue < 15 || hue >= 330 ? 'red' : hue < 40 ? 'orange' : hue < 70 ? 'yellow' : hue < 165 ? 'green' : hue < 200 ? 'cyan' : hue < 260 ? 'blue' : hue < 300 ? 'purple' : 'pink'
  return hi < 0.35 ? `dark ${name}` : lo > 0.7 ? `pale ${name}` : name
}

/**
 * A cut-out photo's colours by tone, for the design chat: each tone's share of the photo's area and its
 * commonest colours, so a request such as "the white petals" can be matched to `data-tone`.
 */
export function tonesOf(d: Design): { tone: 'light' | 'dark' | 'other'; share: number; colours: { hex: string; name: string }[] }[] {
  const area = new Map<string, number>()
  for (const p of d.photo ?? []) area.set(p.hex, (area.get(p.hex) ?? 0) + decodeRuns(p.d).reduce((n, r) => n + r.len, 0))
  const total = [...area.values()].reduce((n, v) => n + v, 0) || 1
  return (['light', 'dark', 'other'] as const).map(tone => {
    const mine = [...area.entries()].filter(([hex]) => toneOf(hex) === tone).sort((a, b) => b[1] - a[1])
    return { tone, share: Math.round((mine.reduce((n, [, v]) => n + v, 0) / total) * 100), colours: mine.slice(0, 4).map(([hex]) => ({ hex, name: hueName(hex) })) }
  })
}

// a photo colour moved toward the tint by `amount` (0 to 1) when its lightness matches the tone; a light
// colour keeps some of its lightness so white petals turn a clear red, not a dark one
function tinted(hex: string, t: { hex: string; tone: string; amount: number }): string {
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16)
  const lum = (0.2126 * ch(hex, 0) + 0.7152 * ch(hex, 2) + 0.0722 * ch(hex, 4)) / 255
  if ((t.tone === 'light' || t.tone === 'dark') && toneOf(hex) !== t.tone) return hex
  const to = t.hex.replace('#', '')
  if (!/^[0-9a-fA-F]{6}$/.test(to)) return hex
  // at most 90%, so the photo's shading still shows when it is all that colour
  const a = Math.max(0, Math.min(1, t.amount)) * 0.9
  // keep the photo's shading: the tint is scaled by how light the colour is
  const shade = 0.55 + 0.45 * lum
  return [0, 2, 4].map(i => Math.round(ch(hex, i) * (1 - a) + ch(to, i) * shade * a).toString(16).padStart(2, '0')).join('')
}

type Run = { x: number; y: number; len: number }
// each photo's runs, read once
const photoRuns = new WeakMap<object, { hex: string; runs: Run[] }[]>()
// for each photo and `data-parts`, which part every pixel belongs to
const partMaps = new WeakMap<object, Map<string, { map: Int16Array; count: number } | undefined>>()

/**
 * Which part each pixel of a photo belongs to, from the outlines in a `data-parts`: "W H; x,y x,y …; x,y …",
 * traced on an image W by H of the same photo. A pixel just outside every outline (a traced edge is never
 * exact) goes to the nearest one; the rest belong to none (-1).
 */
function partsOf(d: Design, spec: string): { map: Int16Array; count: number } | undefined {
  const key = d.photo ?? d
  let known = partMaps.get(key)
  if (!known) partMaps.set(key, (known = new Map()))
  if (known.has(spec)) return known.get(spec)
  const [size, ...outlines] = spec.split(';').map(x => x.trim()).filter(Boolean)
  const [W, H] = (size ?? '').split(/[\s,]+/).map(Number) as [number, number]
  const polys = outlines.map(o => [...o.matchAll(/(-?[\d.]+)\s*,\s*(-?[\d.]+)/g)].map(m => [(Number(m[1]) / W) * d.w, (Number(m[2]) / H) * d.h] as [number, number])).filter(p => p.length >= 3)
  let made: { map: Int16Array; count: number } | undefined
  if (W > 0 && H > 0 && polys.length) {
    const near = Math.max(d.w, d.h) * 0.05, map = new Int16Array(d.w * d.h).fill(-1)
    for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
      const px = x + 0.5, py = y + 0.5
      let best = -1, dist = near
      for (let i = 0; i < polys.length; i++) {
        const p = polys[i]!
        let inside = false, edge = Infinity
        for (let a = 0, b = p.length - 1; a < p.length; b = a++) {
          const [ax, ay] = p[a]!, [bx, by] = p[b]!
          if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside
          const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)))
          edge = Math.min(edge, Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)))
        }
        if (inside) { best = i; break }
        if (edge < dist) { dist = edge; best = i }
      }
      map[y * d.w + x] = best
    }
    made = { map, count: polys.length }
  }
  known.set(spec, made)
  return made
}

// a photo's runs with the tint on its parts in turn: each is fully the tint before the next one starts
function tintedParts(list: { hex: string; runs: Run[] }[], w: number, parts: { map: Int16Array; count: number }, tint: Tint): { hex: string; runs: Run[] }[] {
  const out = new Map<string, Run[]>()
  const add = (hex: string, x: number, y: number, len: number): void => {
    let runs = out.get(hex)
    if (!runs) out.set(hex, (runs = []))
    runs.push({ x, y, len })
  }
  for (const p of list) {
    const hexOf = new Map<number, string>()
    const colour = (part: number): string => {
      let hex = hexOf.get(part)
      if (hex === undefined) hexOf.set(part, (hex = part < 0 ? p.hex : tinted(p.hex, { ...tint, amount: Math.max(0, Math.min(1, tint.amount * parts.count - part)) })))
      return hex
    }
    for (const r of p.runs) {
      let from = r.x, hex = colour(parts.map[r.y * w + r.x]!)
      for (let x = r.x + 1; x < r.x + r.len; x++) {
        const next = colour(parts.map[r.y * w + x]!)
        if (next !== hex) { add(hex, from, r.y, x - from); from = x; hex = next }
      }
      add(hex, from, r.y, r.x + r.len - from)
    }
  }
  return [...out].map(([hex, runs]) => {
    runs.sort((a, b) => a.y - b.y || a.x - b.x)
    const joined: Run[] = []
    for (const r of runs) {
      const last = joined[joined.length - 1]
      if (last && last.y === r.y && last.x + last.len === r.x) last.len += r.len
      else joined.push({ ...r })
    }
    return { hex, runs: joined }
  })
}

/** How a photo takes a colour: which, on which tone, how far (0 to 1), and the `data-parts` it goes by. */
type Tint = { hex: string; tone: string; amount: number; parts?: string }

/**
 * A cut-out photo drawn with its top-left at (ox, oy), `k` units a pixel.
 *
 * @param cut - Rows of the photo above this one are drawn dark grey (the part not yet filled); 0 for none.
 */
export function photoBody(d: Design, ox: number, oy: number, k: number, cut: number, tint?: Tint): string {
  const list = d.photo ?? []
  let parts = photoRuns.get(list)
  if (!parts) { parts = list.map(p => ({ hex: p.hex, runs: decodeRuns(p.d) })); photoRuns.set(list, parts) }
  const scale = k === 1 ? '' : ` scale(${n2(k)})`
  let out = `<g fill="none" stroke-width="1.2" transform="translate(${n2(ox)} ${n2(oy + 0.5 * k)})${scale}">`
  const split = tint?.parts ? partsOf(d, tint.parts) : undefined
  for (const p of split && tint ? tintedParts(parts, d.w, split, tint) : parts) {
    const hex = tint && !split ? tinted(p.hex, tint) : p.hex
    if (cut <= 0) { out += `<path stroke="#${hex}" d="${encodeRuns(p.runs)}"/>`; continue }
    const above = p.runs.filter(r => r.y < cut), below = p.runs.filter(r => r.y >= cut)
    if (below.length) out += `<path stroke="#${hex}" d="${encodeRuns(below)}"/>`
    if (above.length) out += `<path stroke="#${greyOf(p.hex)}" d="${encodeRuns(above)}"/>`
  }
  return out + '</g>'
}

/**
 * A photo sticker for the share used.
 *
 * `fill`: the photo fills from the bottom: the share used keeps its colours, the rest is dark grey, and the
 * figure sits under it on a pill of the state colour. `bar`: the photo as it is, a bar under it filling in
 * the state colour, the figure beside the bar. `badge`: the photo as it is, the figure on a pill of the state
 * colour over its top-right corner.
 */
function photoArt(d: Design, u: number, c: string, show: string): Art {
  const { w, h } = d
  // the figure's height follows the photo's size, so a small and a large photo look alike once sized
  const fh = Math.max(8, Math.round(Math.max(w, h) * 0.11))
  const figW = (k: number) => ((`${k}%`.length - 1) * 8.4 + 6) * (fh / 10)
  const draw = (ox: number, oy: number, cut: number): string => photoBody(d, ox, oy, 1, cut)
  if (show === 'bar') {
    const bh = Math.max(6, Math.round(fh * 0.9)), gap = Math.round(fh * 0.5)
    // room beside the bar for the widest figure, 100%, on its pill
    const room = figW(100) + fh * 0.8 + gap
    const bw = Math.max(w - room, fh * 4)
    const W = Math.max(w, bw + room), y = h + gap
    const fw = ((bw - 4) * u) / 100
    return {
      w: W, h: h + gap + Math.max(bh, fh),
      body: draw((W - w) / 2, 0, 0) +
        `<rect x="1" y="${n2(y)}" width="${n2(bw)}" height="${bh}" rx="${n2(bh / 2)}" ${SHADE}/><rect x="1" y="${n2(y)}" width="${n2(bw)}" height="${bh}" rx="${n2(bh / 2)}" ${LINE} stroke-width="1.5"/>` +
        (fw > 0.5 ? `<rect x="3" y="${n2(y + 2)}" width="${n2(fw)}" height="${bh - 4}" rx="${n2(Math.min((bh - 4) / 2, fw / 2))}" fill="${c}"/>` : '') +
        `<rect x="${n2(bw + gap / 2)}" y="${n2(y + bh / 2 - fh * 0.8)}" width="${n2(figW(u) + fh * 0.8)}" height="${n2(fh * 1.6)}" rx="${n2(fh * 0.8)}" ${SHADE}/>` +
        figure(u, bw + gap / 2 + (figW(u) + fh * 0.8) / 2, y + bh / 2, fh),
    }
  }
  if (show === 'badge') {
    const ph = fh * 1.7, pw = figW(u) + fh * 1.1
    const pad = Math.round(ph / 2)
    return {
      w: w + pad, h: h + pad,
      body: draw(0, pad, 0) +
        `<rect x="${n2(w + pad - pw - 1)}" y="1" width="${n2(pw)}" height="${n2(ph)}" rx="${n2(ph / 2)}" fill="${c}" stroke="#ffffff" stroke-opacity=".9" stroke-width="1.5"/>` +
        figure(u, w + pad - pw / 2 - 1, 1 + ph / 2, fh),
    }
  }
  // fill
  const ph = fh * 1.7, gap = Math.round(fh * 0.4)
  const pw = figW(u) + fh * 1.1
  const W = Math.max(w, pw + 2)
  return {
    w: W, h: h + gap + ph,
    body: draw((W - w) / 2, 0, Math.round(h * (1 - u / 100))) +
      `<rect x="${n2((W - pw) / 2)}" y="${n2(h + gap)}" width="${n2(pw)}" height="${n2(ph)}" rx="${n2(ph / 2)}" fill="${c}"/>` +
      figure(u, W / 2, h + gap + ph / 2, fh),
  }
}

/** The sticker styles drawn here, by name, with the label the editor shows. */
export const STYLES: Record<string, { label: string; draw: (used: number, colour: string) => Art }> = {
  battery: { label: 'Battery', draw: battery },
  ring: { label: 'Ring', draw: ring },
  capsule: { label: 'Capsule', draw: capsule },
}

// ---- designs the person makes with Claude ----

/** What a design template may hold, for the chat that writes it. */
export const TEMPLATE_RULES = [
  'Write one SVG: <svg viewBox="0 0 W H"> with W and H at most 220, and inside it only these elements: g, rect, circle,',
  'ellipse, line, path, polygon, polyline. Allowed attributes: x, y, width, height, rx, ry, cx, cy, r, x1, y1, x2, y2, d, points,',
  'fill, stroke, stroke-width, stroke-linecap, stroke-linejoin, opacity, fill-opacity, stroke-opacity, transform, and the three',
  'data- attributes below. No text elements, ids, gradients, filters, url(), style, images, scripts or animation.',
  'The sticker shows how much of the context window is used (0-100%). Three markers make it live:',
  '1. data-gauge on one rect: the full gauge. data-gauge="x" fills it from the left, "y" from the bottom; its width or height is',
  'scaled to the share used. Give it no fill: it takes the colour of how full it is (green, amber past half, red past 80%).',
  '2. data-colour="1" on any other element makes its fill (or stroke, when its fill is none) that same colour.',
  '3. <g data-figure="CX CY H"/> marks where the share is written, centred on (CX, CY) and H units tall; add fill="#hex" on it to',
  'colour the figure (default white). Never write digits yourself.',
  '4. <g data-photo="ID X Y H"/> places one of the person\'s cut-out photos (listed with their ids when there are any) with',
  'its top-left at (X, Y), H units tall; its width follows its shape. Add data-fill="1" on it to make the photo itself the',
  'gauge: its used share keeps its colours from the bottom up and the rest turns dark grey. Add data-tint="#hex" on it to',
  'colour the photo itself toward that colour as the context fills (unchanged at 0%, fully that colour at 100%), and',
  'data-tone="light" (whites and pale greys, such as white petals) or "dark" (blacks and deep shadows) to colour only those.',
  'Add data-parts="W H; x,y x,y x,y ...; x,y x,y x,y ..." beside data-tint to colour the photo part by part: W H is the size of its',
  'reference image, then comes one outline per part, in the order they change, traced on that image in its pixels (10 to 18 points',
  'each, following the part closely). As the context fills, each part in turn goes from its own colours to fully the tint, then the',
  'next one starts; at 100% all of them are done. The picture itself stays as it is. With data-tone only that tone inside the',
  'outlines changes. One outline colours just that part, so any part of a photo can be coloured alone. Use a photo whenever the',
  'person asks for theirs, and size the viewBox around it. A sticker may leave out the figure when the person asks.',
  '5. data-show="A B" on any element or group shows it only while the share used is at least A and below B (0 to 101), for',
  'stages: a part that appears past 80%, another look below half. Several elements with different ranges make a design that',
  'changes as the context fills.',
  '6. <g data-frames="X Y H"/> shows a picture you draw with a program of your own, H units tall with its top-left at (X, Y): use it',
  'for any change the markers above do not make. Write the program in a second fenced block, ```js. It defines',
  'function pixel(x, y, t), which returns the colour [r, g, b, a] (0 to 255, or null for clear) of the point (x, y) when the share',
  'used is t (0 to 1). x and y are pixels of the reference image, whose size is W by H (with no photo, 0 to 100 both ways).',
  'photo(x, y) is the photo\'s own colour there, as [r, g, b, a]: return it as it is to keep the picture, and change only what the',
  'person asks: colour any part, or read the photo from another point to move, drop, turn, bend, shrink or grow a part, fade it,',
  'make it glow, or draw something new. You also have inside([[x, y], ...], x, y) for a part you traced, mix(a, b, k) for numbers or',
  'colours, clamp(v, lo, hi), light([r, g, b]) from 0 to 1, and rand(n), steady for each n. const area = [x0, y0, x1, y1] draws more',
  'than the photo\'s own area, for parts that leave it. Plain JavaScript with no imports; it runs for t = 0, 0.04, ... 1 at every',
  'pixel, so work out what does not depend on x and y once, outside the function.',
  'Keep it clean and flat unless they ask otherwise, and add nothing the person did not ask for. When there is a gauge or a filling photo,',
  'make its empty part visible on both dark and light wallpapers (for example a translucent dark body with a light outline).',
].join(' ')

const ELEMENTS = new Set(['g', 'rect', 'circle', 'ellipse', 'line', 'path', 'polygon', 'polyline'])
const ATTRS = new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'd', 'points', 'fill', 'stroke',
  'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'data-gauge', 'data-colour', 'data-figure',
  'data-photo', 'data-fill', 'data-show', 'data-tint', 'data-tone', 'data-parts', 'data-frames'])

/**
 * Reads a design Claude wrote, keeping only the elements and attributes the rules allow.
 *
 * @returns The design's size and its template, or why it can't be used.
 */
export function readDesign(svg: string): { w: number; h: number; template: string } | { error: string } {
  const m = /<svg[^>]*viewBox="\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*"[^>]*>([\s\S]*)<\/svg>/i.exec(svg)
  if (!m) return { error: 'The design has no <svg viewBox="0 0 W H">.' }
  const w = Number(m[1]), h = Number(m[2])
  if (!(w > 0 && h > 0 && w <= 400 && h <= 400)) return { error: 'The design is not a sensible size.' }
  let out = ''
  let gauges = 0
  const tag = /<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/g
  let t: RegExpExecArray | null
  while ((t = tag.exec(m[3] ?? ''))) {
    const [, close, name, rest, self] = t
    const el = (name ?? '').toLowerCase()
    if (!ELEMENTS.has(el)) continue
    // only g holds other elements: every other element is written self-closed and its closing tag dropped
    if (close) { if (el === 'g') out += '</g>'; continue }
    let attrs = ''
    for (const a of (rest ?? '').matchAll(/([a-zA-Z-]+)\s*=\s*"([^"]*)"/g)) {
      const key = (a[1] ?? '').toLowerCase(), value = a[2] ?? ''
      if (!ATTRS.has(key) || /url\(|javascript:|[<>]/i.test(value)) continue
      attrs += ` ${key}="${value}"`
    }
    if (attrs.includes('data-gauge=')) gauges++
    out += `<${el}${attrs}${self || el !== 'g' ? '/' : ''}>`
  }
  if (gauges === 0 && !/data-figure=|data-fill="1"|data-show=|data-tint=|data-colour="1"|data-frames=/.test(out)) return { error: 'The design has no gauge and no figure, so it would not show the context.' }
  if (out.length > 12000) return { error: 'The design is too long (keep it under 12,000 characters).' }
  return { w, h, template: out }
}

/**
 * Leaves out the elements of a template whose `data-show="A B"` range does not hold the share used; a group
 * goes with everything inside it.
 */
export function stagesOf(template: string, used: number): string {
  if (!template.includes('data-show=')) return template
  let out = '', skip = 0, at = 0
  const tag = /<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/g
  let t: RegExpExecArray | null
  while ((t = tag.exec(template))) {
    const [all, close, name, rest, self] = t
    const text = template.slice(at, t.index)
    at = t.index + all.length
    if (skip > 0) {
      // inside a group being left out: only its depth matters
      if ((name ?? '').toLowerCase() === 'g' && !self) skip += close ? -1 : 1
      continue
    }
    out += text
    const range = /\sdata-show="([\d.]+)\s+([\d.]+)"/.exec(rest ?? '')
    if (!close && range && !(used >= Number(range[1]) && used < Number(range[2]))) {
      if ((name ?? '').toLowerCase() === 'g' && !self) skip = 1
      continue
    }
    out += all
  }
  return out + template.slice(at)
}

/**
 * Fills a design's template for the share used: any cut-out photos it places, the gauge, the coloured parts
 * and the figure.
 *
 * @param designs - The person's designs, for the photos a template places by id.
 */
export function fromTemplate(d: Drawn, used: number, designs?: ReadonlyMap<string, Design>): Art {
  const c = colourOf(used)
  // the person's cut-out photos it places, the photo itself filling when data-fill="1"
  let body = stagesOf(d.template, used).replace(/<g([^>]*?)data-photo="(\d+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.]+)"([^>]*?)\/?>(<\/g>)?/g, (_all, a: string, id: string, x: string, y: string, hh: string, b: string) => {
    const p = designs?.get(id)
    if (!p?.photo || !(Number(hh) > 0)) return ''
    const k = Number(hh) / p.h
    const attrs = `${a} ${b}`
    const cut = /\sdata-fill="1"/.test(attrs) ? Math.round(p.h * (1 - used / 100)) : 0
    const tintHex = /\sdata-tint="(#?[0-9a-fA-F]{6})"/.exec(attrs)?.[1]
    const tone = /\sdata-tone="(light|dark|any)"/.exec(attrs)?.[1] ?? 'any'
    const parts = /\sdata-parts="([^"]*)"/.exec(attrs)?.[1]
    return photoBody(p, Number(x), Number(y), k, cut, tintHex ? { hex: tintHex, tone, amount: used / 100, parts } : undefined)
  })
  // the picture its drawing program made for this share
  body = body.replace(/<g[^>]*?data-frames="([\d.-]+)\s+([\d.-]+)\s+([\d.]+)"[^>]*?\/?>(<\/g>)?/g, (_all, x: string, y: string, hh: string) => {
    const f = d.frames, shown = f?.list.filter(p => p.at <= used).at(-1) ?? f?.list[0]
    return f && shown ? photoBody({ id: '', name: '', w: f.w, h: f.h, photo: shown.paths }, Number(x), Number(y), Number(hh) / f.h, 0) : ''
  })
  body = body.replace(/<rect([^>]*?)data-gauge="(x|y)"([^>]*?)\/>/g, (_all, a: string, axis: string, b: string) => {
    const attrs = `${a} ${b}`
    const num = (k: string) => Number(new RegExp(`\\s${k}="([\\d.-]+)"`).exec(attrs)?.[1] ?? 0)
    const x = num('x'), y = num('y'), w = num('width'), h = num('height')
    const keep = attrs.replace(/\s(x|y|width|height|fill|rx|ry)="[^"]*"/g, '')
    if (used <= 0) return ''
    const fw = axis === 'x' ? (w * used) / 100 : w, fh = axis === 'y' ? (h * used) / 100 : h
    // corners no rounder than the bar is wide or tall, so a short bar stays a bar
    const r = Math.min(num('rx') || num('ry'), fw / 2, fh / 2)
    const geo = `x="${x}" y="${n2(axis === 'y' ? y + h - fh : y)}" width="${n2(fw)}" height="${n2(fh)}"${r > 0 ? ` rx="${n2(r)}"` : ''}`
    return `<rect ${geo} fill="${c}"${keep}/>`
  })
  body = body.replace(/<([a-z]+)([^>]*?)\sdata-colour="1"([^>]*?)(\/?)>/g, (_all, el: string, a: string, b: string, self: string) => {
    const attrs = `${a}${b}`
    const noFill = /\sfill="none"/.test(attrs)
    return `<${el}${noFill ? attrs.replace(/\sstroke="[^"]*"/, '') + ` stroke="${c}"` : attrs.replace(/\sfill="[^"]*"/, '') + ` fill="${c}"`}${self}>`
  })
  body = body.replace(/<g([^>]*?)data-figure="([\d.-]+)\s+([\d.-]+)\s+([\d.]+)"([^>]*?)\/?>(<\/g>)?/g, (_all, a: string, cx: string, cy: string, hh: string, b: string) => {
    const fill = /\sfill="([^"]*)"/.exec(`${a}${b}`)?.[1]
    return figure(used, Number(cx), Number(cy), Number(hh), fill && fill !== 'none' ? fill : '#ffffff')
  })
  return { w: d.w, h: d.h, body }
}

/**
 * The art of a sticker for the share used now, or `undefined` for one this version can't draw.
 *
 * @param art - A sticker's `art`.
 * @param used - Share of the context used, 0 to 100.
 * @param designs - The person's designs and photos, by id, for `custom:` and `photo:` stickers.
 * @param show - How a photo sticker shows the share used (see {@link SHOWS}).
 */
export function artOf(art: string, used: number, designs?: ReadonlyMap<string, Design>, show?: string): Art | undefined {
  const u = Math.max(0, Math.min(100, Math.round(used)))
  if (art.startsWith('custom:')) {
    const d = designs?.get(art.slice(7))
    return d?.template ? fromTemplate({ ...d, template: d.template }, u, designs) : undefined
  }
  if (art.startsWith('photo:')) {
    const d = designs?.get(art.slice(6))
    if (!d?.photo) return undefined
    // the look designed with Claude for this photo, when it has one and the sticker shows it
    if (show === 'look' && d.look) return fromTemplate(d.look, u, designs)
    return photoArt(d, u, colourOf(u), show && SHOWS[show] && show !== 'look' ? show : 'fill')
  }
  const name = art === 'builtin:context' ? 'battery' : art.startsWith('context:') ? art.slice(8) : ''
  const style = STYLES[name]
  return style ? style.draw(u, colourOf(u)) : undefined
}

/** The label of a sticker in the editor's list. */
export function labelOf(art: string, designs?: ReadonlyMap<string, Design>): string {
  if (art.startsWith('custom:')) return designs?.get(art.slice(7))?.name ?? 'My sticker'
  if (art.startsWith('photo:')) return designs?.get(art.slice(6))?.name ?? 'Photo'
  return STYLES[art === 'builtin:context' ? 'battery' : art.slice(8)]?.label ?? art
}

/**
 * Draws the stickers that are on, in a picture `W` × `H` units.
 *
 * @param used - Share of the context used, 0 to 100.
 * @returns A group of the stickers in placing order, or '' when none is on.
 */
export function stickerGroup(stickers: readonly Sticker[], used: number, W: number, H: number, designs?: ReadonlyMap<string, Design>): string {
  let out = ''
  for (const s of stickers) {
    const a = s.on ? artOf(s.art, used, designs, s.show) : undefined
    if (!a) continue
    // `size` is the sticker's longer side, so tall and wide ones of the same size look alike
    const k = (s.size * W) / Math.max(a.w, a.h)
    out += `<g transform="translate(${n2(s.x * W)} ${n2(s.y * H)}) rotate(${n2(s.tilt)}) scale(${Math.round(k * 10000) / 10000 || 0.0001}) translate(${n2(-a.w / 2)} ${n2(-a.h / 2)})">${a.body}</g>`
  }
  return out ? `<g data-stickers="1">${out}</g>` : ''
}

/**
 * Puts stickers on a picture, where the app will draw them over the photo and under any motion.
 *
 * A moving picture takes them in its one SVG, before its motion. A still picture of two layers takes them
 * in a layer of their own; one of a single layer takes them in it while it stays within one SVG's limit,
 * else becomes two layers, the photo and the stickers.
 *
 * @param svg - A wallpaper's picture, as saved or with motion.
 * @param group - From {@link stickerGroup}.
 */
export function dress(svg: string, group: string): string {
  if (!group) return svg
  const style = svg.lastIndexOf('<style>')
  if (svg.includes('data-motion="1"') && style > 0) return svg.slice(0, style) + group + svg.slice(style)
  const layers = layersOf(svg)
  const view = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)
  const W = view?.[1] ?? '1600', H = view?.[2] ?? '1000'
  const own = `<svg data-layer="${layers.length}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${group}</svg>`
  const end = svg.lastIndexOf('</svg>')
  if (layers.length > 1) return svg.slice(0, end) + own + svg.slice(end)
  if (svg.length + group.length <= MAX_CHARS) return svg.slice(0, end) + group + svg.slice(end)
  // a one-layer still with no room left becomes two layers: the photo and the stickers; the glass setting
  // moves to the outer SVG, where the plugin reads it
  const glass = /^<svg[^>]*?\s(data-glass="[^"]*")/.exec(svg)?.[1]
  const inner = svg.replace(/^<svg /, '<svg data-layer="0" ').replace(/\sdata-glass="[^"]*"/, '')
  return `<svg ${glass ? `${glass} ` : ''}xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${inner}${own}</svg>`
}

/**
 * How much room the photo may take with these stickers on, in characters.
 *
 * @param chars - Length of the stickers' group at full size.
 * @returns The converter's budgets, or `undefined` when the usual ones leave room enough.
 */
export function roomFor(chars: number, moving: boolean): { layer: number; total: number } | undefined {
  if (chars <= 0) return undefined
  // slack: placing a sticker or a new figure changes its numbers by a few characters
  const need = chars + 600
  if (moving) {
    // the usual 118,000 leaves about 13,000 for motion
    const total = Math.max(40000, 118000 - need)
    return { layer: total, total }
  }
  if (2000000 + need <= MAX_TOTAL) return undefined
  return { layer: 125000, total: Math.max(80000, MAX_TOTAL - need - 400) }
}
