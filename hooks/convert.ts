// Redraws a photo as an SVG the Claude desktop app can use as a background.
//
// The app draws backgrounds from SVG alone and drops embedded images, so the photo becomes horizontal
// runs of colour: one stroked path per palette colour. The work is done by helpers/convert.wasm (built from
// tools/convert.wasm.ts): a hook may compute for 10 seconds of its own time, which the plugin's script
// runtime can't convert a photo in, while WebAssembly runs at native speed on every platform.

/** RGBA pixels of a decoded image, row by row from the top-left, 4 bytes per pixel. */
export type Pixels = { width: number; height: number; rgba: Uint8Array }

/**
 * How the photo is framed.
 *
 * `aspect` is the frame's width over its height. `zoom` is 1 when the photo just covers the frame
 * (as CSS `cover`) and grows as the frame shrinks over it. `panX`/`panY` move the photo's centre away
 * from the frame's centre, in fractions of the frame. `dim` is the share of black laid over the
 * photo (0 to 1) so text stays readable.
 */
export type Frame = { aspect: number; zoom: number; panX: number; panY: number; dim: number }

/** A converted picture: the SVG text, its size in pixels, colour and layer counts, and its length in characters. */
// `preview`: the same frame small, made with the picture outside Claude Code (helpers/convert.js)
export type Converted = { svg: string; width: number; height: number; colours: number; layers: number; chars: number; preview?: string }

/**
 * Finds the part of the photo the frame shows.
 *
 * @param src - The photo; only its size is used.
 * @param f - The frame.
 * @returns The crop in photo pixels (`sx`, `sy`, `sw`, `sh`), and the pan clamped so the crop stays inside
 *   the photo.
 */
export function cropOf(src: Pixels, f: Frame): { sx: number; sy: number; sw: number; sh: number; panX: number; panY: number } {
  let sw = src.width, sh = sw / f.aspect
  if (sh > src.height) { sh = src.height; sw = sh * f.aspect }
  sw /= f.zoom; sh /= f.zoom
  const maxX = (src.width - sw) / 2 / sw, maxY = (src.height - sh) / 2 / sh
  const panX = Math.max(-maxX, Math.min(maxX, f.panX)), panY = Math.max(-maxY, Math.min(maxY, f.panY))
  const sx = (src.width - sw) / 2 - panX * sw, sy = (src.height - sh) / 2 - panY * sh
  return { sx, sy, sw, sh, panX, panY }
}

type Wasm = {
  memory: WebAssembly.Memory
  input(n: number): number
  load(n: number): number
  output(): number
  width(): number
  height(): number
  panX(): number
  panY(): number
  convert(aspect: number, zoom: number, panX: number, panY: number, dim: number, moving: number): number
  resultWidth(): number
  resultHeight(): number
  resultColours(): number
  resultLayers(): number
  overview(width: number): number
  budget(layer: number, total: number): void
}

let compiled: Promise<WebAssembly.Module> | undefined

// a fresh instance per photo: its memory (about 65 MB for a 1600 px photo) goes when it is dropped
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function open($: any, bmp: string): Promise<Wasm | string> {
  compiled ??= $.wasm.compile('../helpers/convert.wasm')
  const module = await compiled!
  const instance = new WebAssembly.Instance(module, { env: { abort() { throw new Error('the converter stopped') } } })
  const x = instance.exports as unknown as Wasm
  // a read holds at most 4 MiB; a multiple of 3 bytes keeps each piece's base64 free of padding
  const size = (await $.fs.stat(bmp)).size as number
  let b64 = ''
  for (let at = 0; at < size; at += 3 * 1024 * 1024) {
    b64 += ((await $.fs.read(bmp, { as: 'bytes', offset: at, length: 3 * 1024 * 1024 })) as { base64: string }).base64
  }
  const text = new TextEncoder().encode(b64)
  const p = x.input(text.length)
  new Uint8Array(x.memory.buffer).set(text, p)
  if (x.load(text.length) !== 0) return 'That photo could not be read.'
  return x
}

function svgAt(x: Wasm, n: number): string {
  return new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.output(), n))
}

/** What a conversion reports besides the picture. */
export type ConvertInfo = { panX: number; panY: number; srcW: number; srcH: number; ms: number; error?: string }

/**
 * Converts the framed part of a photo into the largest runs-of-colour SVG that fits the app's limits.
 *
 * For each colour count (40, 32, 24, 16) the widest output width whose SVG fits is found by a short
 * binary search between 240 and 1920 px. Between 40 and 32 colours a clearly wider result (20% or more) is
 * preferred; 24 and 16 are tried only when not even 32 colours fit, since fewer turn skin and fabric into flat
 * patches with hard edges. The search stops once a result is at least 960 px wide.
 *
 * @param $ - The plugin's engine interface.
 * @param bmp - Path of the photo as a 24- or 32-bit BMP.
 * @param f - The frame over the photo, and the dim applied to it.
 * @param moving - Whether the wallpaper will carry motion. The app animates a background only when it is a
 *   single SVG, so a moving picture is one layer of at most 118,000 characters, leaving about 13,000 of the
 *   app's 131,072 for its motion; a still one may use two layers (250,000 of the app's 262,144).
 * @param room - Smaller budgets, in characters, for each layer and the whole picture, leaving room for
 *   stickers; left out, the usual ones above.
 * @returns The picture, or `undefined` if even the narrowest width does not fit at 16 colours, and the pan
 *   clamped so the frame stays inside the photo.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function convertPhoto($: any, bmp: string, f: Frame, moving: boolean, room?: { layer: number; total: number }): Promise<{ result?: Converted; info: ConvertInfo }> {
  const t0 = Date.now()
  const x = await open($, bmp)
  if (typeof x === 'string') return { info: { panX: f.panX, panY: f.panY, srcW: 0, srcH: 0, ms: 0, error: x } }
  if (room) x.budget(room.layer, room.total)
  const n = x.convert(f.aspect, f.zoom, f.panX, f.panY, f.dim, moving ? 1 : 0)
  const info = { panX: x.panX(), panY: x.panY(), srcW: x.width(), srcH: x.height(), ms: Date.now() - t0 }
  if (n === 0) return { info }
  const svg = svgAt(x, n)
  return { info, result: { svg, width: x.resultWidth(), height: x.resultHeight(), colours: x.resultColours(), layers: x.resultLayers(), chars: svg.length } }
}

/**
 * Draws the whole photo small, for the map the frame is dragged over in the editor.
 *
 * @param $ - The plugin's engine interface.
 * @param bmp - Path of the photo as a BMP.
 * @param width - Width of the map in pixels.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function overviewOf($: any, bmp: string, width = 160): Promise<string | undefined> {
  const x = await open($, bmp)
  if (typeof x === 'string') return undefined
  return svgAt(x, x.overview(width))
}

