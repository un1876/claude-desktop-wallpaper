// Turns a cut-out photo (a subject on a transparent ground) into a sticker the app can draw: like the
// wallpaper itself, the app takes no embedded images, so the photo becomes horizontal runs of colour, one
// stroked path per palette colour, and the transparent pixels are simply left out.
//
// Everything here works on bytes and text; the cutting out is helpers/cutout.js (macOS Vision), run by host.ts.

import type { Pixels } from './convert'

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Decodes base64 text into bytes. */
export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '')
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let o = 0
  for (let i = 0; i + 1 < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]!), b = B64.indexOf(clean[i + 1]!)
    const c = i + 2 < clean.length ? B64.indexOf(clean[i + 2]!) : -1
    const d = i + 3 < clean.length ? B64.indexOf(clean[i + 3]!) : -1
    out[o++] = (a << 2) | (b >> 4)
    if (c >= 0 && o < out.length) out[o++] = ((b & 15) << 4) | (c >> 2)
    if (d >= 0 && o < out.length) out[o++] = ((c & 3) << 6) | d
  }
  return out.subarray(0, o)
}

/**
 * Reads a BMP of 24 or 32 bits a pixel, as macOS `sips` writes it (32 bits keep the transparency).
 *
 * @returns The pixels, or why they could not be read.
 */
export function readBmp(bytes: Uint8Array): Pixels | string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 54 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) return 'That is not a BMP.'
  const offset = view.getUint32(10, true)
  const header = view.getUint32(14, true)
  const width = view.getInt32(18, true)
  const rawHeight = view.getInt32(22, true)
  const bits = view.getUint16(28, true)
  const compression = view.getUint32(30, true)
  if (bits !== 32 && bits !== 24) return `A BMP of ${bits} bits a pixel can't be read.`
  if (compression !== 0 && compression !== 3) return 'A compressed BMP can\'t be read.'
  const height = Math.abs(rawHeight)
  const topDown = rawHeight < 0
  // channel masks: in the header from version 4 on, else right after it; the usual order when absent
  let masks = [0xff0000, 0xff00, 0xff, 0xff000000]
  if (compression === 3) {
    const at = header >= 52 ? 54 : 14 + header
    masks = [view.getUint32(at, true), view.getUint32(at + 4, true), view.getUint32(at + 8, true), header >= 56 ? view.getUint32(at + 12, true) : 0]
  }
  const shiftOf = (m: number): number => { let s = 0; if (m === 0) return -1; while (((m >>> s) & 1) === 0) s++; return s }
  const shifts = masks.map(shiftOf)
  const stride = Math.ceil((width * bits) / 32) * 4
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const row = offset + (topDown ? y : height - 1 - y) * stride
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      if (bits === 24) {
        const p = row + x * 3
        rgba[o] = bytes[p + 2]!; rgba[o + 1] = bytes[p + 1]!; rgba[o + 2] = bytes[p]!; rgba[o + 3] = 255
      } else {
        const v = view.getUint32(row + x * 4, true)
        for (let c = 0; c < 4; c++) rgba[o + c] = shifts[c]! < 0 ? 255 : (v & masks[c]!) >>> shifts[c]!
      }
    }
  }
  return { width, height, rgba }
}

/** A photo sticker's picture: its size in pixels and one path of runs per colour. */
export type PhotoPaths = { w: number; h: number; paths: { hex: string; d: string }[] }

// median cut: splits the colour box with the widest channel at its median until there are `count` boxes
function palette(colours: number[][], count: number): number[][] {
  let boxes: number[][][] = [colours]
  while (boxes.length < count) {
    let best = -1, bestRange = 0, bestChannel = 0
    boxes.forEach((box, i) => {
      if (box.length < 2) return
      for (let c = 0; c < 3; c++) {
        let lo = 255, hi = 0
        for (const p of box) { if (p[c]! < lo) lo = p[c]!; if (p[c]! > hi) hi = p[c]! }
        if (hi - lo > bestRange) { bestRange = hi - lo; best = i; bestChannel = c }
      }
    })
    if (best < 0 || bestRange < 4) break
    const box = boxes[best]!.slice().sort((a, b) => a[bestChannel]! - b[bestChannel]!)
    const mid = box.length >> 1
    boxes = [...boxes.slice(0, best), box.slice(0, mid), box.slice(mid), ...boxes.slice(best + 1)]
  }
  return boxes.map(box => [0, 1, 2].map(c => Math.round(box.reduce((n, p) => n + p[c]!, 0) / box.length)))
}

const hexOf = (c: number[]): string => c.map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')

/**
 * Redraws a cut-out photo as runs of colour, leaving out its transparent pixels.
 *
 * @param px - The cut-out, at the size it will be drawn (one unit a pixel).
 * @param colours - How many colours to keep.
 * @returns The picture, or `undefined` when nothing in it is opaque.
 */
export function photoFromPixels(px: Pixels, colours = 24): PhotoPaths | undefined {
  const { width: w, height: h, rgba } = px
  const seen: number[][] = []
  for (let i = 0; i < w * h; i++) if (rgba[i * 4 + 3]! >= 128) seen.push([rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!])
  if (seen.length === 0) return undefined
  const pal = palette(seen, colours)
  const nearest = new Map<number, number>()
  const indexOf = (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b
    const hit = nearest.get(key)
    if (hit !== undefined) return hit
    let best = 0, dist = Infinity
    pal.forEach((p, i) => {
      const d = (p[0]! - r) ** 2 * 0.3 + (p[1]! - g) ** 2 * 0.59 + (p[2]! - b) ** 2 * 0.11
      if (d < dist) { dist = d; best = i }
    })
    nearest.set(key, best)
    return best
  }
  // runs of one colour along each row, written relative to the run before in the same colour
  const runs: { x: number; y: number; len: number }[][] = pal.map(() => [])
  for (let y = 0; y < h; y++) {
    let x = 0
    while (x < w) {
      const o = (y * w + x) * 4
      if (rgba[o + 3]! < 128) { x++; continue }
      const k = indexOf(rgba[o]!, rgba[o + 1]!, rgba[o + 2]!)
      let len = 1
      while (x + len < w) {
        const q = (y * w + x + len) * 4
        if (rgba[q + 3]! < 128 || indexOf(rgba[q]!, rgba[q + 1]!, rgba[q + 2]!) !== k) break
        len++
      }
      runs[k]!.push({ x, y, len })
      x += len
    }
  }
  const paths = pal.map((p, k) => ({ hex: hexOf(p), d: encodeRuns(runs[k]!) })).filter(p => p.d)
  return { w, h, paths }
}

/** Writes runs as `M x y h n m dx dy h n …`, each relative to the end of the run before when shorter. */
export function encodeRuns(runs: readonly { x: number; y: number; len: number }[]): string {
  let out = '', px: number | undefined, py = 0
  for (const r of runs) {
    const abs = `M${r.x} ${r.y}`
    const rel = px === undefined ? abs : `m${r.x - px} ${r.y - py}`
    out += (rel.length < abs.length ? rel : abs) + `h${r.len}`
    px = r.x + r.len; py = r.y
  }
  return out
}

/** Reads runs back from a path written by {@link encodeRuns}. */
export function decodeRuns(d: string): { x: number; y: number; len: number }[] {
  const out: { x: number; y: number; len: number }[] = []
  let x = 0, y = 0
  for (const m of d.matchAll(/([Mm])(-?\d+) (-?\d+)h(\d+)/g)) {
    if (m[1] === 'M') { x = Number(m[2]); y = Number(m[3]) } else { x += Number(m[2]); y += Number(m[3]) }
    const len = Number(m[4])
    out.push({ x, y, len })
    x += len
  }
  return out
}

/** The characters a photo sticker's paths take. */
export const charsOf = (p: PhotoPaths): number => p.paths.reduce((n, q) => n + q.d.length + 40, 0)

/** Writes bytes as base64 text. */
export function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!, b = bytes[i + 1], c = bytes[i + 2]
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!
    out += b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!
    out += c === undefined ? '=' : B64[c & 63]!
  }
  return out
}

/**
 * A photo sticker's picture as a 24-bit BMP, `scale` pixels a unit, on a mid grey so its white and its dark
 * parts both show: for a photo kept from before its cut-out image was, so Claude can still look at it.
 */
export function bmpOfPhoto(p: PhotoPaths, scale = 4): Uint8Array {
  const w = p.w * scale, h = p.h * scale, stride = Math.ceil((w * 3) / 4) * 4
  const out = new Uint8Array(54 + stride * h)
  const view = new DataView(out.buffer)
  out[0] = 0x42; out[1] = 0x4d
  view.setUint32(2, out.length, true); view.setUint32(10, 54, true); view.setUint32(14, 40, true)
  view.setInt32(18, w, true); view.setInt32(22, -h, true); view.setUint16(26, 1, true); view.setUint16(28, 24, true)
  view.setUint32(34, stride * h, true)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set([0x80, 0x80, 0x80], 54 + y * stride + x * 3)
  for (const path of p.paths) {
    const [r, g, b] = [0, 2, 4].map(i => parseInt(path.hex.slice(i, i + 2), 16))
    for (const run of decodeRuns(path.d)) {
      for (let dy = 0; dy < scale; dy++) {
        const row = 54 + (run.y * scale + dy) * stride
        for (let x = run.x * scale; x < (run.x + run.len) * scale && x < w; x++) out.set([b!, g!, r!], row + x * 3)
      }
    }
  }
  return out
}

/** A photo sticker's picture as RGBA pixels, clear where there is none. */
export function pixelsOf(p: PhotoPaths): Uint8Array {
  const out = new Uint8Array(p.w * p.h * 4)
  for (const path of p.paths) {
    const [r, g, b] = [0, 2, 4].map(i => parseInt(path.hex.slice(i, i + 2), 16))
    for (const run of decodeRuns(path.d)) for (let x = run.x; x < run.x + run.len; x++) out.set([r!, g!, b!, 255], (run.y * p.w + x) * 4)
  }
  return out
}
