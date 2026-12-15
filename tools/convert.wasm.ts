// The photo conversion of hooks/convert.ts, in AssemblyScript, compiled to helpers/convert.wasm.
//
// A plugin hook may compute for 10 seconds of its own time, and the conversion runs the encoder up to
// about 28 times in a binary search, which takes far longer than that in the plugin's script runtime.
// WebAssembly runs at native speed inside the plugin on every platform, so no outside program is needed.
//
// Build: npx asc tools/convert.wasm.ts -o helpers/convert.wasm -O3 --runtime minimal --noAssert (assemblyscript 0.27)
// The host makes a new instance for each photo, so the minimal runtime never needs to collect garbage.
//
// The host writes a BMP, base64 encoded, at `input(n)` and calls `load(n)`; `convert` or `overview` then
// writes the SVG as ASCII at `output()` and returns its length. Results of the last conversion are read
// with the getters below.

// ---- input and output buffers ----

let inBuf = new Uint8Array(0)
let outBuf = new Uint8Array(1 << 16)
let outLen = 0

/** Makes room for `n` bytes of base64 text and returns where the host writes them. */
export function input(n: i32): usize {
  inBuf = new Uint8Array(n)
  return inBuf.dataStart
}

/** Where the last SVG starts. */
export function output(): usize {
  return outBuf.dataStart
}

// ---- the photo ----

let srcW = 0
let srcH = 0
let src = new Uint8Array(0) // RGB, 3 bytes per pixel, top-down

function b64(c: i32): i32 {
  if (c >= 65 && c <= 90) return c - 65
  if (c >= 97 && c <= 122) return c - 71
  if (c >= 48 && c <= 57) return c + 4
  if (c == 43 || c == 45) return 62
  if (c == 47 || c == 95) return 63
  return -1
}

/**
 * Decodes the base64 BMP the host wrote with `input(n)`.
 *
 * @returns 0 on success, 1 if it is not a 24- or 32-bit BMP.
 */
export function load(n: i32): i32 {
  // base64 to bytes
  const bytes = new Uint8Array((n * 3) / 4 + 3)
  let acc = 0, bits = 0, m = 0
  for (let i = 0; i < n; i++) {
    const v = b64(inBuf[i])
    if (v < 0) continue
    acc = (acc << 6) | v
    bits += 6
    if (bits >= 8) { bits -= 8; bytes[m++] = <u8>((acc >> bits) & 255) }
  }
  inBuf = new Uint8Array(0)
  if (m < 54 || bytes[0] != 66 || bytes[1] != 77) return 1
  const offset = <i32>u32le(bytes, 10)
  const width = <i32>u32le(bytes, 18)
  const rawH = <i32>u32le(bytes, 22)
  const bpp = <i32>bytes[28] | (<i32>bytes[29] << 8)
  if (bpp != 24 && bpp != 32) return 1
  const height = rawH < 0 ? -rawH : rawH
  const stride = <i32>Math.ceil(<f64>(width * bpp) / 32) * 4
  const per = bpp / 8
  src = new Uint8Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    const row = offset + (rawH > 0 ? height - 1 - y : y) * stride
    for (let x = 0; x < width; x++) {
      const at = row + x * per
      const o = (y * width + x) * 3
      src[o] = bytes[at + 2]; src[o + 1] = bytes[at + 1]; src[o + 2] = bytes[at]
    }
  }
  srcW = width; srcH = height
  return 0
}

function u32le(b: Uint8Array, o: i32): u32 {
  return <u32>b[o] | (<u32>b[o + 1] << 8) | (<u32>b[o + 2] << 16) | (<u32>b[o + 3] << 24)
}

export function width(): i32 { return srcW }
export function height(): i32 { return srcH }

// ---- framing (cropOf and framed in convert.ts) ----

let cSx = 0.0, cSy = 0.0, cSw = 0.0, cSh = 0.0, cPanX = 0.0, cPanY = 0.0

function crop(aspect: f64, zoom: f64, panX: f64, panY: f64): void {
  let sw = <f64>srcW, sh = sw / aspect
  if (sh > <f64>srcH) { sh = <f64>srcH; sw = sh * aspect }
  sw /= zoom; sh /= zoom
  const maxX = (<f64>srcW - sw) / 2 / sw, maxY = (<f64>srcH - sh) / 2 / sh
  cPanX = Math.max(-maxX, Math.min(maxX, panX)); cPanY = Math.max(-maxY, Math.min(maxY, panY))
  cSx = (<f64>srcW - sw) / 2 - cPanX * sw; cSy = (<f64>srcH - sh) / 2 - cPanY * sh
  cSw = sw; cSh = sh
}

/** The pan of the last conversion, clamped so the frame stays inside the photo. */
export function panX(): f64 { return cPanX }
export function panY(): f64 { return cPanY }

let fw = 0, fh = 0
let fpx = new Uint8Array(0) // RGB of the framed picture

function framed(aspect: f64, zoom: f64, panX: f64, panY: f64, dim: f64, w: i32): void {
  const h = <i32>Math.round(<f64>w / aspect)
  crop(aspect, zoom, panX, panY)
  fpx = new Uint8Array(w * h * 3)
  fw = w; fh = h
  const kx = cSw / <f64>w, ky = cSh / <f64>h
  const keep = 1 - dim
  for (let y = 0; y < h; y++) {
    const y0 = <i32>Math.floor(cSy + <f64>y * ky)
    const y1 = max(y0 + 1, <i32>Math.floor(cSy + <f64>(y + 1) * ky))
    for (let x = 0; x < w; x++) {
      const x0 = <i32>Math.floor(cSx + <f64>x * kx)
      const x1 = max(x0 + 1, <i32>Math.floor(cSx + <f64>(x + 1) * kx))
      let r = 0, g = 0, b = 0, n = 0
      for (let yy = y0; yy < y1; yy += 1 + ((y1 - y0) >> 2)) {
        const row = min(srcH - 1, max(0, yy)) * srcW
        for (let xx = x0; xx < x1; xx += 1 + ((x1 - x0) >> 2)) {
          const i = (row + min(srcW - 1, max(0, xx))) * 3
          r += src[i]; g += src[i + 1]; b += src[i + 2]; n++
        }
      }
      const o = (y * w + x) * 3
      fpx[o] = <u8>Math.round((<f64>r / n) * keep)
      fpx[o + 1] = <u8>Math.round((<f64>g / n) * keep)
      fpx[o + 2] = <u8>Math.round((<f64>b / n) * keep)
    }
  }
}

// ---- palette (quantize in convert.ts) ----

let palR = new Int32Array(0), palG = new Int32Array(0), palB = new Int32Array(0)
let palN = 0
let index = new Uint8Array(0)
const lookup = new Int32Array(1 << 18)

// a stable sort of packed 0xRRGGBB values by one channel, as Array.prototype.sort is stable
function sortBy(a: Int32Array, axis: i32): Int32Array {
  const shift = 16 - axis * 8
  const count = new Int32Array(257)
  for (let i = 0; i < a.length; i++) count[((a[i] >> shift) & 255) + 1]++
  for (let v = 0; v < 256; v++) count[v + 1] += count[v]
  const out = new Int32Array(a.length)
  for (let i = 0; i < a.length; i++) { const k = (a[i] >> shift) & 255; out[count[k]++] = a[i] }
  return out
}

function quantize(n: i32, k: i32): void {
  const step = max(1, n / 40000)
  const sample = new Int32Array((n + step - 1) / step)
  let s = 0
  for (let i = 0; i < n; i += step) sample[s++] = (<i32>fpx[i * 3] << 16) | (<i32>fpx[i * 3 + 1] << 8) | <i32>fpx[i * 3 + 2]
  let boxes: Int32Array[] = [sample]
  while (boxes.length < k) {
    let bi = -1, bestRange = -1, bestAxis = 0
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]
      if (b.length < 2) continue
      for (let a = 0; a < 3; a++) {
        const shift = 16 - a * 8
        let lo = 255, hi = 0
        for (let j = 0; j < b.length; j++) { const v = (b[j] >> shift) & 255; if (v < lo) lo = v; if (v > hi) hi = v }
        if (hi - lo > bestRange) { bestRange = hi - lo; bi = i; bestAxis = a }
      }
    }
    if (bi < 0 || bestRange <= 0) break
    const b = sortBy(boxes[bi], bestAxis)
    const mid = b.length >> 1
    const next: Int32Array[] = []
    for (let i = 0; i < bi; i++) next.push(boxes[i])
    next.push(b.subarray(0, mid)); next.push(b.subarray(mid))
    for (let i = bi + 1; i < boxes.length; i++) next.push(boxes[i])
    boxes = next
  }
  palN = boxes.length
  palR = new Int32Array(palN); palG = new Int32Array(palN); palB = new Int32Array(palN)
  for (let i = 0; i < palN; i++) {
    const b = boxes[i]
    let r = 0.0, g = 0.0, bl = 0.0
    for (let j = 0; j < b.length; j++) { r += <f64>((b[j] >> 16) & 255); g += <f64>((b[j] >> 8) & 255); bl += <f64>(b[j] & 255) }
    palR[i] = <i32>Math.round(r / b.length); palG[i] = <i32>Math.round(g / b.length); palB[i] = <i32>Math.round(bl / b.length)
  }
  lookup.fill(-1)
  index = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const r = <i32>fpx[i * 3], g = <i32>fpx[i * 3 + 1], b = <i32>fpx[i * 3 + 2]
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2)
    let best = lookup[key]
    if (best < 0) {
      let bd = Infinity
      best = 0
      for (let j = 0; j < palN; j++) {
        const dr = <f64>(r - palR[j]), dg = <f64>(g - palG[j]), db = <f64>(b - palB[j])
        const dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11
        if (dd < bd) { bd = dd; best = j }
      }
      lookup[key] = best
    }
    index[i] = <u8>best
  }
}

// ---- smoothing (modeFilter in convert.ts) ----

const tally = new Uint16Array(256)
const seen = new Int32Array(9)

function modeFilter(w: i32, h: i32): Uint8Array {
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = <i32>index[y * w + x], bestN = 0, ns = 0
      for (let dy = -1; dy <= 1; dy++) {
        const yy = min(h - 1, max(0, y + dy))
        for (let dx = -1; dx <= 1; dx++) {
          const xx = min(w - 1, max(0, x + dx))
          const v = <i32>index[yy * w + xx]
          if (tally[v] == 0) seen[ns++] = v
          tally[v] = tally[v] + 1
          if (<i32>tally[v] > bestN) { bestN = <i32>tally[v]; best = v }
        }
      }
      out[y * w + x] = <u8>best
      for (let i = 0; i < ns; i++) tally[seen[i]] = 0
    }
  }
  return out
}

// ---- writing ASCII ----

let buf = new Uint8Array(1 << 16)
let len = 0

function room(n: i32): void {
  if (len + n <= buf.length) return
  let size = buf.length
  while (size < len + n) size <<= 1
  const grown = new Uint8Array(size)
  grown.set(buf.subarray(0, len))
  buf = grown
}
function str(s: string): void {
  room(s.length)
  for (let i = 0; i < s.length; i++) buf[len++] = <u8>s.charCodeAt(i)
}
function num(v: i32): void {
  room(12)
  if (v < 0) { buf[len++] = 45; v = -v }
  if (v == 0) { buf[len++] = 48; return }
  let d = 1
  while (d * 10 <= v) d *= 10
  while (d > 0) { buf[len++] = <u8>(48 + (v / d) % 10); d /= 10 }
}
function digits(v: i32): i32 {
  let n = v < 0 ? 2 : 1
  if (v < 0) v = -v
  while (v >= 10) { v /= 10; n++ }
  return n
}
const HEX = '0123456789abcdef'
function hex(c: i32): void {
  str('#')
  const parts: i32[] = [palR[c], palG[c], palB[c]]
  for (let i = 0; i < 3; i++) { room(2); buf[len++] = <u8>HEX.charCodeAt(parts[i] >> 4); buf[len++] = <u8>HEX.charCodeAt(parts[i] & 15) }
}
function copy(from: Uint8Array, start: i32, n: i32): void {
  room(n)
  for (let i = 0; i < n; i++) buf[len++] = from[start + i]
}

// ---- encoding (encode in convert.ts) ----

let resW = 0, resH = 0, resColours = 0, resLayers = 0, resChars = 0, resFits = false

function encode(colours: i32, layerBudget: i32, maxLayers: i32, budget: i32): void {
  const w = fw, h = fh
  quantize(w * h, colours)
  const idx = modeFilter(w, h)
  const counts = new Int32Array(palN)
  for (let i = 0; i < idx.length; i++) counts[idx[i]]++
  let ground = 0
  for (let k = 1; k < palN; k++) if (counts[k] > counts[ground]) ground = k

  // every path, written one after another into `paths`, with where each starts and how long it is
  len = 0
  const starts: i32[] = [], lens: i32[] = []
  // a colour's path is cut into pieces of at most this many characters, each its own <path>, so a layer of the
  // app's 131,072 can always hold one: on a sharp still one colour alone came to 148,393 (12-15)
  const piece = max(20000, layerBudget - 4000)
  for (let k = 0; k < palN; k++) {
    if (k == ground || counts[k] == 0) continue
    let start = len
    str('<path stroke="'); hex(k); str('" d="')
    let first = true, px0 = 0, py = 0
    for (let y = 0; y < h; y++) {
      const row = y * w
      let x = 0
      while (x < w) {
        if (<i32>idx[row + x] != k) { x++; continue }
        if (!first && len - start > piece) {
          str('"/>')
          starts.push(start); lens.push(len - start)
          start = len
          str('<path stroke="'); hex(k); str('" d="')
          first = true
        }
        const s = x
        while (x < w && <i32>idx[row + x] == k) x++
        const absLen = 1 + digits(s) + 1 + digits(y)
        const relLen = first ? absLen : 1 + digits(s - px0) + 1 + digits(y - py)
        if (!first && relLen < absLen) { str('m'); num(s - px0); str(' '); num(y - py) } else { str('M'); num(s); str(' '); num(y) }
        str('h'); num(x - s)
        first = false; px0 = x; py = y
      }
    }
    str('"/>')
    starts.push(start); lens.push(len - start)
  }
  const paths = buf.slice(0, len)

  // largest first, as Array.prototype.sort (stable) orders them by length
  const order: i32[] = []
  for (let i = 0; i < starts.length; i++) order.push(i)
  for (let i = 1; i < order.length; i++) {
    const v = order[i]
    let j = i - 1
    while (j >= 0 && lens[order[j]] < lens[v]) { order[j + 1] = order[j]; j-- }
    order[j + 1] = v
  }

  // the fixed parts of each layer, as in convert.ts
  const openLen = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ').length + digits(w) + 1 + digits(h) + ('" preserveAspectRatio="xMidYMid slice">').length
  const strokes = '<g fill="none" stroke-width="1.2" transform="translate(0 .5)">'
  const close = '</g></g></svg>'
  len = 0
  str('<rect width="'); num(w); str('" height="'); num(h); str('" fill="'); hex(ground); str('"/>')
  const groundRect = buf.slice(0, len)
  const fixed = openLen + 3 + strokes.length + close.length + 40

  const layerOf = new Int32Array(order.length)
  const sizes: i32[] = [fixed + groundRect.length]
  resW = w; resH = h; resColours = palN; resFits = false
  for (let n = 0; n < order.length; n++) {
    const p = order[n]
    let li = -1
    for (let i = 0; i < sizes.length; i++) if (sizes[i] + lens[p] <= layerBudget) { li = i; break }
    if (li < 0) {
      if (sizes.length >= maxLayers) { resLayers = 0; resChars = i32.MAX_VALUE; return }
      sizes.push(fixed); li = sizes.length - 1
    }
    layerOf[n] = li; sizes[li] += lens[p]
  }
  const layers = sizes.length

  // the document: one SVG, or an SVG holding one per layer
  len = 0
  if (layers > 1) { str('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '); num(w); str(' '); num(h); str('" preserveAspectRatio="xMidYMid slice">') }
  for (let li = 0; li < layers; li++) {
    str('<svg ')
    if (layers > 1) { str('data-layer="'); num(li); str('" ') }
    str('xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '); num(w); str(' '); num(h); str('" preserveAspectRatio="xMidYMid slice">')
    str('<g>'); str(strokes)
    if (li == 0) copy(groundRect, 0, groundRect.length)
    for (let n = 0; n < order.length; n++) if (layerOf[n] == li) copy(paths, starts[order[n]], lens[order[n]])
    str(close)
  }
  if (layers > 1) str('</svg>')
  resLayers = layers; resChars = len; resFits = len <= budget
}

function keep(): void {
  if (outBuf.length < len) outBuf = new Uint8Array(len)
  outBuf.set(buf.subarray(0, len))
  outLen = len
}

let bestW = 0, bestH = 0, bestColours = 0, bestLayers = 0

// a still picture: up to 16 layers of 125,000 characters
const STILL_LAYERS = 16
const STILL_TOTAL = 2000000

// budgets the host sets for the next `convert`, leaving room for stickers; 0 keeps the usual ones
let overLayer = 0, overTotal = 0

/**
 * Sets the budgets of the next `convert`, in characters: each layer's, and the whole picture's. 0 keeps
 * the usual budget (118,000 moving; 125,000 a layer and 2,000,000 in all still).
 */
export function budget(layer: i32, total: i32): void {
  overLayer = layer; overTotal = total
}

/**
 * Converts the framed part of the photo into the largest runs-of-colour SVG that fits the app's limits,
 * as `convert` in convert.ts does (same search, same budgets).
 *
 * @returns The SVG's length in bytes at `output()`, or 0 if even the narrowest width does not fit.
 */
export function convert(aspect: f64, zoom: f64, panX: f64, panY: f64, dim: f64, moving: bool): i32 {
  crop(aspect, zoom, panX, panY)
  const px = cPanX, py = cPanY
  const layerBudget = overLayer > 0 ? overLayer : moving ? 118000 : 125000
  // a still picture may be many layers: the app draws at least 17 stacked (about 2,000,000 characters, 12-15),
  // while a moving one must be one SVG
  const budget = overTotal > 0 ? overTotal : moving ? 118000 : STILL_TOTAL
  const maxLayers = moving ? 1 : STILL_LAYERS
  let haveBest = false
  outLen = 0
  const counts: i32[] = [40, 32, 24, 16]
  for (let c = 0; c < 4; c++) {
    let lo = 240, hi = min(1920, max(240, <i32>Math.round(<f64>srcW * zoom)))
    let found = false, fW = 0, fH = 0, fC = 0, fL = 0
    let fBuf = new Uint8Array(0)
    // to the pixel: stopping within 16 px left up to about 14,000 characters of the budget unused on a detailed
    // photo, which a moving picture needs (12-15)
    for (let i = 0; i < 12 && hi - lo > 1; i++) {
      const w = <i32>Math.round(<f64>(lo + hi) / 2)
      framed(aspect, zoom, px, py, dim, w); encode(counts[c], layerBudget, maxLayers, budget)
      if (resFits) { found = true; fW = resW; fH = resH; fC = resColours; fL = resLayers; fBuf = buf.slice(0, len); lo = w } else hi = w
    }
    if (!found) {
      framed(aspect, zoom, px, py, dim, lo); encode(counts[c], layerBudget, maxLayers, budget)
      if (resFits) { found = true; fW = resW; fH = resH; fC = resColours; fL = resLayers; fBuf = buf.slice(0, len) }
    }
    if (found && (!haveBest || <f64>fW > <f64>bestW * 1.2)) {
      haveBest = true; bestW = fW; bestH = fH; bestColours = fC; bestLayers = fL
      if (outBuf.length < fBuf.length) outBuf = new Uint8Array(fBuf.length)
      outBuf.set(fBuf); outLen = fBuf.length
    }
    if (haveBest && bestW >= 960) break
    // colours come first: 24 or 16 are tried only when not even 32 fit. With them a wider picture was taken over
    // one with 40 colours, and skin or a cap became flat patches with hard edges (12-12)
    if (haveBest && counts[c] <= 32) break
  }
  cPanX = px; cPanY = py
  return haveBest ? outLen : 0
}

export function resultWidth(): i32 { return bestW }
export function resultHeight(): i32 { return bestH }
export function resultColours(): i32 { return bestColours }
export function resultLayers(): i32 { return bestLayers }

/**
 * Draws the framed part small, `w` wide, for the editor's preview and the list: a sharp still is some
 * 2,000,000 characters, too many to shrink inside Claude Code (12-15).
 *
 * @returns The SVG's length in bytes at `output()`.
 */
export function small(aspect: f64, zoom: f64, panX: f64, panY: f64, dim: f64, w: i32): i32 {
  framed(aspect, zoom, panX, panY, dim, w)
  encode(24, 1000000000, 1, 1000000000)
  keep()
  return outLen
}

/**
 * Draws the whole photo small, for the map the frame is dragged over in the editor.
 *
 * @returns The SVG's length in bytes at `output()`.
 */
export function overview(w: i32): i32 {
  framed(<f64>srcW / <f64>srcH, 1, 0, 0, 0, w)
  encode(24, 1000000000, 1, 1000000000)
  keep()
  return outLen
}
