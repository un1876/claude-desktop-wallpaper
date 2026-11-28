// The editor's conversion, for the in-app editor: a decoded photo, framed,
// darkened and redrawn as runs of colour in up to two SVG layers. The same
// steps as editor/index.html, with the canvas work (decode, crop, scale) done
// here by hand, since the plugin's runtime has no canvas.

export type Pixels = { width: number; height: number; rgba: Uint8Array }
export type Frame = { aspect: number; zoom: number; panX: number; panY: number; dim: number }
export type Converted = { svg: string; width: number; height: number; colours: number; layers: number; chars: number }

// A BMP as sips writes it (24 or 32 bits, bottom-up or top-down), from a
// binary string (one char per byte).
export function decodeBmp(bin: string): Pixels | undefined {
  if (bin.slice(0, 2) !== 'BM') return undefined
  const u32 = (o: number): number => (bin.charCodeAt(o) | (bin.charCodeAt(o + 1) << 8) | (bin.charCodeAt(o + 2) << 16) | (bin.charCodeAt(o + 3) << 24)) >>> 0
  const offset = u32(10)
  const width = u32(18) | 0
  const rawH = u32(22) | 0
  const bpp = bin.charCodeAt(28) | (bin.charCodeAt(29) << 8)
  if (bpp !== 24 && bpp !== 32) return undefined
  const height = Math.abs(rawH)
  const stride = Math.ceil((width * bpp) / 32) * 4
  const bytes = bpp / 8
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const row = offset + (rawH > 0 ? height - 1 - y : y) * stride
    for (let x = 0; x < width; x++) {
      const at = row + x * bytes
      const o = (y * width + x) * 4
      rgba[o] = bin.charCodeAt(at + 2)
      rgba[o + 1] = bin.charCodeAt(at + 1)
      rgba[o + 2] = bin.charCodeAt(at)
      rgba[o + 3] = 255
    }
  }
  return { width, height, rgba }
}

// Where the frame falls on the photo: the photo covers the frame (as CSS
// "cover"), zoomed, and moved by pan (fractions of the frame), kept inside.
export function cropOf(src: Pixels, f: Frame): { sx: number; sy: number; sw: number; sh: number; panX: number; panY: number } {
  let sw = src.width, sh = sw / f.aspect
  if (sh > src.height) { sh = src.height; sw = sh * f.aspect }
  sw /= f.zoom; sh /= f.zoom
  const maxX = (src.width - sw) / 2 / sw, maxY = (src.height - sh) / 2 / sh
  const panX = Math.max(-maxX, Math.min(maxX, f.panX)), panY = Math.max(-maxY, Math.min(maxY, f.panY))
  const sx = (src.width - sw) / 2 - panX * sw, sy = (src.height - sh) / 2 - panY * sh
  return { sx, sy, sw, sh, panX, panY }
}

// The framed photo at width x height, each output pixel the average of the
// photo pixels it covers, then darkened.
export function framed(src: Pixels, f: Frame, width: number): Pixels {
  const height = Math.round(width / f.aspect)
  const { sx, sy, sw, sh } = cropOf(src, f)
  const out = new Uint8Array(width * height * 4)
  const kx = sw / width, ky = sh / height
  const keep = 1 - f.dim
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(sy + y * ky), y1 = Math.max(y0 + 1, Math.floor(sy + (y + 1) * ky))
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(sx + x * kx), x1 = Math.max(x0 + 1, Math.floor(sx + (x + 1) * kx))
      let r = 0, g = 0, b = 0, n = 0
      for (let yy = y0; yy < y1; yy += 1 + ((y1 - y0) >> 2)) {
        const row = Math.min(src.height - 1, Math.max(0, yy)) * src.width
        for (let xx = x0; xx < x1; xx += 1 + ((x1 - x0) >> 2)) {
          const i = (row + Math.min(src.width - 1, Math.max(0, xx))) * 4
          r += src.rgba[i]!; g += src.rgba[i + 1]!; b += src.rgba[i + 2]!; n++
        }
      }
      const o = (y * width + x) * 4
      out[o] = Math.round((r / n) * keep); out[o + 1] = Math.round((g / n) * keep); out[o + 2] = Math.round((b / n) * keep); out[o + 3] = 255
    }
  }
  return { width, height, rgba: out }
}

// Median-cut palette from a sample of the pixels, then each pixel to its nearest colour.
function quantize(data: Uint8Array, n: number, k: number): { palette: string[]; index: Uint8Array } {
  const step = Math.max(1, Math.floor(n / 40000))
  const sample: number[][] = []
  for (let i = 0; i < n; i += step) sample.push([data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!])
  let boxes: number[][][] = [sample]
  while (boxes.length < k) {
    let bi = -1, bestRange = -1, bestAxis = 0
    boxes.forEach((b, i) => {
      if (b.length < 2) return
      for (let a = 0; a < 3; a++) {
        let lo = 255, hi = 0
        for (const p of b) { const v = p[a]!; if (v < lo) lo = v; if (v > hi) hi = v }
        if (hi - lo > bestRange) { bestRange = hi - lo; bi = i; bestAxis = a }
      }
    })
    if (bi < 0 || bestRange <= 0) break
    const b = boxes[bi]!.sort((p, q) => p[bestAxis]! - q[bestAxis]!)
    const mid = b.length >> 1
    boxes = [...boxes.slice(0, bi), b.slice(0, mid), b.slice(mid), ...boxes.slice(bi + 1)]
  }
  const pal = boxes.map(b => {
    let r = 0, g = 0, bl = 0
    for (const p of b) { r += p[0]!; g += p[1]!; bl += p[2]! }
    return [r, g, bl].map(v => Math.round(v / b.length))
  })
  const cache = new Map<number, number>()
  const index = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2)
    let best = cache.get(key)
    if (best === undefined) {
      let bd = Infinity
      best = 0
      for (let j = 0; j < pal.length; j++) {
        const c = pal[j]!
        const dr = r - c[0]!, dg = g - c[1]!, db = b - c[2]!
        const dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11
        if (dd < bd) { bd = dd; best = j }
      }
      cache.set(key, best)
    }
    index[i] = best
  }
  const palette = pal.map(c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join(''))
  return { palette, index }
}

// Each pixel takes the commonest colour of its 3 x 3 neighbourhood: fewer lone pixels, fewer runs.
function modeFilter(idx: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(idx.length)
  const tally = new Uint16Array(256)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = idx[y * w + x]!, bestN = 0
      const seen: number[] = []
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy))
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx))
          const v = idx[yy * w + xx]!
          if (tally[v] === 0) seen.push(v)
          tally[v] = tally[v]! + 1
          if (tally[v]! > bestN) { bestN = tally[v]!; best = v }
        }
      }
      out[y * w + x] = best
      for (const v of seen) tally[v] = 0
    }
  }
  return out
}

// The picture as stroke runs, one path per colour, packed into layers.
function encode(px: Pixels, colours: number, layerBudget: number, maxLayers: number, budget: number): Converted & { fits: boolean } {
  const { width, height } = px
  const { palette, index } = quantize(px.rgba, width * height, colours)
  const idx = modeFilter(index, width, height)
  const counts = new Uint32Array(palette.length)
  for (let i = 0; i < idx.length; i++) counts[idx[i]!] = counts[idx[i]!]! + 1
  let ground = 0
  for (let k = 1; k < palette.length; k++) if (counts[k]! > counts[ground]!) ground = k
  const paths: string[] = []
  for (let k = 0; k < palette.length; k++) {
    if (k === ground || counts[k] === 0) continue
    const parts: string[] = []
    let px0: number | undefined, py = 0
    for (let y = 0; y < height; y++) {
      const row = y * width
      let x = 0
      while (x < width) {
        if (idx[row + x] !== k) { x++; continue }
        const s = x
        while (x < width && idx[row + x] === k) x++
        const abs = `M${s} ${y}`
        const rel = px0 === undefined ? abs : `m${s - px0} ${y - py}`
        parts.push((rel.length < abs.length ? rel : abs) + `h${x - s}`)
        px0 = x; py = y
      }
    }
    paths.push(`<path stroke="${palette[k]}" d="${parts.join('')}"/>`)
  }
  const open = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice">`
  const strokes = '<g fill="none" stroke-width="1.2" transform="translate(0 .5)">'
  const close = '</g></g></svg>'
  const groundRect = `<rect width="${width}" height="${height}" fill="${palette[ground]}"/>`
  const fixed = open.length + 3 + strokes.length + close.length + 40
  const layers: string[][] = [[groundRect]]
  const sizes = [fixed + groundRect.length]
  for (const p of paths.sort((a, b) => b.length - a.length)) {
    let li = sizes.findIndex(sz => sz + p.length <= layerBudget)
    if (li < 0) {
      if (layers.length >= maxLayers) return { fits: false, svg: '', width, height, colours: palette.length, layers: 0, chars: Infinity }
      layers.push([]); sizes.push(fixed); li = layers.length - 1
    }
    layers[li]!.push(p); sizes[li] = sizes[li]! + p.length
  }
  const docs = layers.map((parts, i) => open.replace('<svg ', `<svg data-layer="${i}" `) + '<g>' + strokes + parts.join('') + close)
  const svg = docs.length === 1
    ? docs[0]!.replace(' data-layer="0"', '')
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice">${docs.join('')}</svg>`
  return { fits: svg.length <= budget, svg, width, height, colours: palette.length, layers: docs.length, chars: svg.length }
}

// The largest picture that fits: for each colour count, the widest width
// whose text fits (a few trials), preferring size over colours.
export function convert(src: Pixels, f: Frame, moving: boolean): Converted | undefined {
  const layerBudget = moving ? 118000 : 125000
  const budget = moving ? 118000 : 250000
  const maxLayers = moving ? 1 : 2
  let best: (Converted & { fits: boolean }) | undefined
  for (const colours of [40, 32, 24, 16]) {
    let lo = 240, hi = Math.min(1920, Math.max(240, Math.round(src.width * f.zoom)))
    let found: (Converted & { fits: boolean }) | undefined
    for (let i = 0; i < 6 && hi - lo > 16; i++) {
      const w = Math.round((lo + hi) / 2)
      const out = encode(framed(src, f, w), colours, layerBudget, maxLayers, budget)
      if (out.fits) { found = out; lo = w } else hi = w
    }
    if (!found) {
      const out = encode(framed(src, f, lo), colours, layerBudget, maxLayers, budget)
      if (out.fits) found = out
    }
    if (found && (!best || found.width > best.width * 1.2)) best = found
    if (best && best.width >= 960) break
  }
  return best ? { svg: best.svg, width: best.width, height: best.height, colours: best.colours, layers: best.layers, chars: best.chars } : undefined
}

// The whole photo, small, for the map the frame is dragged over.
export function overview(src: Pixels, width: number): string {
  const f: Frame = { aspect: src.width / src.height, zoom: 1, panX: 0, panY: 0, dim: 0 }
  return encode(framed(src, f, width), 24, 1e9, 1, 1e9).svg
}
