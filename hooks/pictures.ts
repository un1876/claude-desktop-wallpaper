// What the Claude desktop app can draw as a background, and small pictures of wallpapers for the panel.

import { parsePaths, sizeOf } from './motion'

/** Most characters the app draws in one background, all layers together. */
export const MAX_TOTAL = 2100000
/** Most characters the app draws in one SVG; a moving background must fit in one. */
export const MAX_CHARS = 131072

/**
 * Splits a picture into the SVGs to draw.
 *
 * @param svg - A picture. A still one may wrap its layers as `<svg data-layer="N">` children.
 * @returns The layers in paint order, or the picture itself when it has no layers.
 */
export function layersOf(svg: string): string[] {
  const nested = svg.match(/<svg data-layer="\d+"[\s\S]*?<\/svg>/g)
  return nested && nested.length > 0 ? nested : [svg]
}

/**
 * Checks a picture against what the app will draw.
 *
 * @param svg - A picture, still or with motion (`data-motion="1"`).
 * @returns Why it can't be drawn, or `undefined` when it can. A moving picture must be one SVG within
 *   `MAX_CHARS`; a still one within `MAX_TOTAL` with each layer within `MAX_CHARS`. Embedded images and
 *   scripts are refused because the app drops them.
 */
export function problemWith(svg: string): string | undefined {
  if (!svg.startsWith('<svg')) return "This isn't an SVG saved by the editor."
  if (/<image|<foreignObject|<script/i.test(svg)) return "This SVG holds things the app won't draw (embedded pictures or scripts)."
  if (svg.includes('data-motion="1"')) return svg.length > MAX_CHARS ? `Too large to move (${svg.length.toLocaleString('en-US')} of ${MAX_CHARS.toLocaleString('en-US')} characters).` : undefined
  if (svg.length > MAX_TOTAL) return `The picture is too large (${svg.length.toLocaleString('en-US')} characters; the limit is ${MAX_TOTAL.toLocaleString('en-US')}).`
  if (layersOf(svg).some(l => l.length > MAX_CHARS)) return 'One layer of the picture is over 131,072 characters.'
  return undefined
}

/** Thumbnails already drawn, by wallpaper id. */
export const thumbs = new Map<string, string>()

/**
 * Draws a small version of a wallpaper for the panel.
 *
 * The picture's runs are painted into a grid and each cell takes its commonest colour. The result is
 * written as runs again (one path per colour) so a 160-column preview stays around 30,000 characters.
 *
 * @param svg - A picture made of runs of colour.
 * @param cols - Width of the thumbnail in cells; the height follows the picture's shape.
 */
export function thumbnail(svg: string, cols = 64): string {
  const { W: VW, H: VH } = sizeOf(svg)
  const rows = Math.max(1, Math.round((cols * VH) / VW))
  // a picture drawn small and scaled up has its runs in the smaller units of its scale(k) group
  const k = Number(/<g transform="scale\(([\d.]+)\)"/.exec(svg.slice(0, svg.indexOf('<path')))?.[1] ?? 1) || 1
  const W = VW / k, H = VH / k
  const ground = /<rect width="\d+" height="\d+" fill="#([0-9a-f]{6})"/.exec(svg)?.[1] ?? '000000'
  const parsed = parsePaths(svg)
  const votes: Map<string, number>[] = Array.from({ length: cols * rows }, () => new Map())
  for (const p of parsed?.paths ?? []) {
    for (const r of p.runs) {
      const cy = Math.min(rows - 1, Math.floor((r.y / H) * rows))
      for (let x = r.x; x < r.x + r.len; x += 2) {
        const cx = Math.min(cols - 1, Math.floor((x / W) * cols))
        const m = votes[cy * cols + cx]!
        m.set(p.hex, (m.get(p.hex) ?? 0) + 2)
      }
    }
  }
  const cellArea = (W / cols) * (H / rows)
  const pick = (i: number): string => {
    let best = ground, n = 0, sum = 0
    for (const [hex, c] of votes[i]!) { sum += c; if (c > n) { n = c; best = hex } }
    return sum < cellArea / 2 ? ground : best
  }
  const byColour = new Map<string, string[]>()
  const last = new Map<string, { x: number; y: number }>()
  for (let y = 0; y < rows; y++) {
    let x = 0
    while (x < cols) {
      const c = pick(y * cols + x)
      let e = x + 1
      while (e < cols && pick(y * cols + e) === c) e++
      if (c !== ground) {
        const prev = last.get(c)
        const abs = `M${x} ${y}`
        const rel = prev ? `m${x - prev.x} ${y - prev.y}` : abs
        const list = byColour.get(c) ?? []
        list.push((rel.length < abs.length ? rel : abs) + `h${e - x}`)
        byColour.set(c, list)
        last.set(c, { x: e, y })
      }
      x = e
    }
  }
  let body = ''
  for (const [c, parts] of byColour) body += `<path stroke="#${c}" d="${parts.join('')}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols} ${rows}" preserveAspectRatio="xMidYMid slice"><rect width="${cols}" height="${rows}" fill="#${ground}"/><g fill="none" stroke-width="1.1" transform="translate(0 .5)">${body}</g></svg>`
}

/**
 * The part of a picture a window shows. The app fills the window with the picture and cuts off what
 * overflows, evenly on both sides (`xMidYMid slice`).
 *
 * @param W - The picture's width, in any unit.
 * @param H - The picture's height, in the same unit.
 * @param aspect - The window's width over its height.
 * @returns The part shown, in the picture's units.
 */
export function visiblePart(W: number, H: number, aspect: number): { x: number; y: number; w: number; h: number } {
  if (!(aspect > 0) || !(W > 0) || !(H > 0)) return { x: 0, y: 0, w: W, h: H }
  if (W / H > aspect) {
    const w = H * aspect
    return { x: (W - w) / 2, y: 0, w, h: H }
  }
  const h = W / aspect
  return { x: 0, y: (H - h) / 2, w: W, h }
}

/** A part of a picture, in fractions of its width and height from the top-left. */
export type Shown = { x: number; y: number; w: number; h: number }

/**
 * The part of a picture that shows in the conversation with no side panel open. The app fills its whole
 * window with the picture, and the session list on the left always covers some of it.
 *
 * @param aspect - The picture's width over its height.
 * @param win - The app's window, in points.
 * @param list - The session list's width, in points.
 */
export function sectionPart(aspect: number, win: { w: number; h: number }, list: number): Shown {
  const v = visiblePart(aspect, 1, win.w / win.h)
  const left = Math.min(0.5, list / win.w)
  return { x: (v.x + v.w * left) / aspect, y: v.y, w: (v.w * (1 - left)) / aspect, h: v.h }
}

/** The part of the picture under the session list, left of {@link sectionPart}, in the same fractions. */
export function listPart(aspect: number, win: { w: number; h: number }, list: number): Shown {
  const v = visiblePart(aspect, 1, win.w / win.h)
  const left = Math.min(0.5, list / win.w)
  return { x: v.x / aspect, y: v.y, w: (v.w * left) / aspect, h: v.h }
}

/**
 * Cuts a small picture to one part of it. The result keeps a `viewBox="0 0 w h"` of whole numbers, as
 * {@link withGlass} reads it.
 *
 * @param thumb - From {@link thumbnail}, one SVG with no nested ones.
 */
export function partOf(thumb: string, part: Shown): string {
  const { W, H } = sizeOf(thumb)
  const w = Math.max(1, Math.round(W * part.w)), h = Math.max(1, Math.round(H * part.h))
  if (w === W && h === H) return thumb
  const inner = thumb.slice(thumb.indexOf('>') + 1, thumb.lastIndexOf('</svg>'))
  // clipped to the part, for a viewer that would draw past the frame
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice"><defs><clipPath id="wc"><rect width="${w}" height="${h}"/></clipPath></defs><g clip-path="url(#wc)"><g transform="translate(${(-W * part.x).toFixed(2)} ${(-H * part.y).toFixed(2)})">${inner}</g></g></svg>`
}

/**
 * Adds the app's chat glass to a preview, so blur and shade can be judged before saving.
 *
 * The middle 56% (where the conversation sits) is blurred and shaded, and a few bars stand in for text.
 *
 * @param thumb - A thumbnail from {@link thumbnail}.
 * @param blur - Blur behind the chat, in pixels of the app window.
 * @param shade - Opacity of the dark layer behind the chat, 0 to 1.
 * @param chat - Where the chat's column is, in fractions of the picture's width.
 */
export function withGlass(thumb: string, blur: number, shade: number, chat: { x: number; w: number } = { x: 0.22, w: 0.56 }): string {
  const m = /viewBox="0 0 (\d+) (\d+)"/.exec(thumb)
  const cols = Number(m?.[1] ?? 192), rows = Number(m?.[2] ?? 120)
  const inner = thumb.slice(thumb.indexOf('>') + 1, thumb.lastIndexOf('</svg>'))
  const x = cols * chat.x, w = cols * chat.w
  // the blur is given in app pixels; the app window is about 2000 px wide
  const sd = (blur * cols) / 2000
  const bar = (bx: number, by: number, bw: number, c: string) => `<rect x="${(x + w * bx).toFixed(1)}" y="${(rows * by).toFixed(1)}" width="${(w * bw).toFixed(1)}" height="${(rows * 0.025).toFixed(1)}" rx=".6" fill="${c}"/>`
  return thumb.slice(0, thumb.indexOf('>') + 1) +
    `<defs><clipPath id="gc"><rect x="${x.toFixed(1)}" width="${w.toFixed(1)}" height="${rows}"/></clipPath>` +
    (sd > 0 ? `<filter id="gb" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="${sd.toFixed(2)}"/></filter>` : '') + '</defs>' +
    inner +
    `<g clip-path="url(#gc)">${sd > 0 ? `<g filter="url(#gb)">${inner}</g>` : ''}<rect x="${x.toFixed(1)}" width="${w.toFixed(1)}" height="${rows}" fill="#0f1622" opacity="${shade}"/></g>` +
    bar(0.62, 0.12, 0.3, '#e6ebf3') + bar(0.06, 0.22, 0.86, '#e6ebf3') + bar(0.06, 0.3, 0.7, '#e6ebf3') + bar(0.06, 0.38, 0.78, '#e6ebf3') + bar(0.55, 0.5, 0.37, '#e6ebf3') + bar(0.06, 0.6, 0.62, '#e6ebf3') +
    '</svg>'
}
