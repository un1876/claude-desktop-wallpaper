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

/** A sticker placed on a wallpaper. */
export type Sticker = {
  /** Unique on its wallpaper. */
  id: string
  /** `context:<style>`, one of {@link STYLES}, or `custom:<design id>`, one the person designed. */
  art: string
  /** Centre, in fractions of the picture from its top-left. */
  x: number
  y: number
  /** The sticker's longer side, as a fraction of the picture's width. */
  size: number
  /** Tilt in degrees, clockwise. */
  tilt: number
  on: boolean
}

/** A sticker's drawing in its own units: its size and the SVG inside it. */
export type Art = { w: number; h: number; body: string }

/** A sticker the person designed: a name and a template (see TEMPLATE_RULES). */
export type Design = { id: string; name: string; w: number; h: number; template: string }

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
  'Make it clean and stylish, flat shapes, no faces. Make the empty part of the gauge visible on both dark and light wallpapers',
  '(for example a translucent dark body with a light outline).',
].join(' ')

const ELEMENTS = new Set(['g', 'rect', 'circle', 'ellipse', 'line', 'path', 'polygon', 'polyline'])
const ATTRS = new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'd', 'points', 'fill', 'stroke',
  'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'data-gauge', 'data-colour', 'data-figure'])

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
  if (gauges === 0 && !out.includes('data-figure=')) return { error: 'The design has no gauge and no figure, so it would not show the context.' }
  if (out.length > 6000) return { error: 'The design is too long (keep it under 6,000 characters).' }
  return { w, h, template: out }
}

/** Fills a design's template for the share used: the gauge, the coloured parts and the figure. */
export function fromTemplate(d: { w: number; h: number; template: string }, used: number): Art {
  const c = colourOf(used)
  let body = d.template.replace(/<rect([^>]*?)data-gauge="(x|y)"([^>]*?)\/>/g, (_all, a: string, axis: string, b: string) => {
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
 * @param designs - The person's designs, by id, for `custom:` stickers.
 */
export function artOf(art: string, used: number, designs?: ReadonlyMap<string, Design>): Art | undefined {
  const u = Math.max(0, Math.min(100, Math.round(used)))
  if (art.startsWith('custom:')) {
    const d = designs?.get(art.slice(7))
    return d ? fromTemplate(d, u) : undefined
  }
  const name = art === 'builtin:context' ? 'battery' : art.startsWith('context:') ? art.slice(8) : ''
  const style = STYLES[name]
  return style ? style.draw(u, colourOf(u)) : undefined
}

/** The label of a sticker in the editor's list. */
export function labelOf(art: string, designs?: ReadonlyMap<string, Design>): string {
  if (art.startsWith('custom:')) return designs?.get(art.slice(7))?.name ?? 'My sticker'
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
    const a = s.on ? artOf(s.art, used, designs) : undefined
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
  if (250000 + need <= MAX_TOTAL) return undefined
  return { layer: 125000, total: Math.max(80000, MAX_TOTAL - need - 400) }
}
