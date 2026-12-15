// Runs helpers/convert.wasm outside Claude Code, where it runs at native speed.
//
// Inside Claude Code 2.1.345 the plugin's WebAssembly runs about 23 times slower than outside it on macOS, and
// slower still on Windows: one conversion ran past the 10 seconds a plugin's handler may run, and the engine
// unloaded the plugin before the editor opened (12-12). host.ts convertOutside runs this file:
//   macOS:   with the JavaScript engine that comes with macOS (jsc), in a sandbox that may read only this folder
//            and the photo, write nothing and reach no network: jsc convert.js -- '<job as JSON>'
//   Windows: in Microsoft Edge with no window, loaded by helpers/convert.html, which gives it the same readFile and
//            print the jsc shell has
//
// The job: { wasm, bmp, op: 'overview', width }                → { svg }
//          { wasm, bmp, op: 'convert', frame, moving, room?, preview? }  → { info, result? }  (as convert.ts
//          convertPhoto; with `preview`, result.preview is the same frame `preview` wide, for the panel: a sharp
//          still is some 2,000,000 characters, too many to shrink inside Claude Code)
// Prints one line of JSON; a failure prints { error }.

// convert.html sets JOB; jsc passes the job as its one argument
const job = JSON.parse(typeof JOB === 'string' ? JOB : arguments[0])
const t0 = Date.now()

function open() {
  // a browser compiles a module this size only asynchronously, so convert.html hands over the instance it made
  const x = typeof WASM_EXPORTS === 'object'
    ? WASM_EXPORTS
    : new WebAssembly.Instance(new WebAssembly.Module(readFile(job.wasm, 'binary')), { env: { abort() { throw new Error('the converter stopped') } } }).exports
  const bmp = readFile(job.bmp, 'binary')
  // the converter takes the BMP as base64 text, written straight into its memory
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const n = bmp.length, len = 4 * Math.ceil(n / 3)
  const at = x.input(len)
  const m = new Uint8Array(x.memory.buffer)
  let o = at
  for (let i = 0; i < n; i += 3) {
    const a = bmp[i], b = i + 1 < n ? bmp[i + 1] : 0, c = i + 2 < n ? bmp[i + 2] : 0
    m[o++] = A.charCodeAt(a >> 2)
    m[o++] = A.charCodeAt(((a & 3) << 4) | (b >> 4))
    m[o++] = i + 1 < n ? A.charCodeAt(((b & 15) << 2) | (c >> 6)) : 61
    m[o++] = i + 2 < n ? A.charCodeAt(c & 63) : 61
  }
  if (x.load(len) !== 0) return 'That photo could not be read.'
  return x
}

// the SVG is plain ASCII
function svgAt(x, n) {
  const bytes = new Uint8Array(x.memory.buffer, x.output(), n)
  let s = ''
  for (let i = 0; i < n; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(n, i + 8192)))
  return s
}

// A still of several layers is cut into horizontal bands, each with its own ground, rather than into sets of
// colours: the app loads the layers one by one when it draws the background anew (another session opened), and
// colour sets came in as scattered dots over black while a band comes in whole over the small picture the
// plugin lays under the layers (12-15)
function bands(svg, limit) {
  const view = /viewBox="0 0 (\d+) (\d+)"/.exec(svg)
  const ground = /<rect width="\d+" height="\d+" fill="(#[0-9a-fA-F]+)"\/>/.exec(svg)
  if (!view || !ground) return undefined
  const W = +view[1], H = +view[2]
  const rows = []
  for (let y = 0; y < H; y++) rows.push([])
  const pathRe = /<path stroke="(#[0-9a-fA-F]+)" d="([^"]*)"\/>/g
  let p
  while ((p = pathRe.exec(svg))) {
    const c = p[1], tokRe = /([Mmh])(-?\d+)(?: (-?\d+))?/g
    let t, x = 0, y = 0
    while ((t = tokRe.exec(p[2]))) {
      if (t[1] === 'M') { x = +t[2]; y = +t[3] } else if (t[1] === 'm') { x += +t[2]; y += +t[3] } else { if (y >= 0 && y < H) rows[y].push([c, x, +t[2]]); x += +t[2] }
    }
  }
  const head = k => `<svg data-layer="${k}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><g><g fill="none" stroke-width="1.2" transform="translate(0 .5)">`
  const out = []
  let pens = new Map(), size = 0, y0 = 0
  const finish = y1 => {
    let body = `<rect y="${y0}" width="${W}" height="${y1 - y0}" fill="${ground[1]}"/>`
    for (const [c, pen] of pens) body += `<path stroke="${c}" d="${pen.d.join('')}"/>`
    out.push(head(out.length) + body + '</g></g></svg>')
    pens = new Map(); size = 0; y0 = y1
  }
  const encode = (y, apply) => {
    let cost = 0
    const seen = new Map()
    for (const [c, x, len] of rows[y]) {
      const pen = seen.get(c) || pens.get(c)
      let seg
      if (!pen) seg = `M${x} ${y}`
      else { const r = `m${x - pen.px} ${y - pen.py}`, a = `M${x} ${y}`; seg = r.length < a.length ? r : a }
      seg += `h${len}`
      cost += seg.length + (pen ? 0 : c.length + 22)
      const next = { px: x + len, py: y, d: pen ? pen.d : [] }
      if (apply) { next.d.push(seg); pens.set(c, next) }
      seen.set(c, next)
    }
    return cost
  }
  for (let y = 0; y < H; y++) {
    if (size > 0 && size + encode(y, false) > limit) finish(y)
    size += encode(y, true)
  }
  finish(H)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${out.join('')}</svg>`
}

function run() {
  const x = open()
  const f = job.frame
  if (job.op === 'overview') return typeof x === 'string' ? { error: x } : { svg: svgAt(x, x.overview(job.width)) }
  if (typeof x === 'string') return { info: { panX: f.panX, panY: f.panY, srcW: 0, srcH: 0, ms: 0, error: x } }
  if (job.room) x.budget(job.room.layer, job.room.total)
  const n = x.convert(f.aspect, f.zoom, f.panX, f.panY, f.dim, job.moving ? 1 : 0)
  const info = { panX: x.panX(), panY: x.panY(), srcW: x.width(), srcH: x.height(), ms: Date.now() - t0 }
  if (n === 0) return { info }
  let svg = svgAt(x, n)
  const banded = x.resultLayers() > 1 ? bands(svg, 122000) : undefined
  if (banded) svg = banded
  const result = { svg, width: x.resultWidth(), height: x.resultHeight(), colours: x.resultColours(), layers: banded ? (svg.match(/data-layer=/g) || []).length : x.resultLayers(), chars: svg.length }
  if (job.preview) result.preview = svgAt(x, x.small(f.aspect, f.zoom, info.panX, info.panY, f.dim, job.preview))
  return { info, result }
}

try {
  print(JSON.stringify(run()))
} catch (err) {
  print(JSON.stringify({ error: String(err && err.message || err) }))
}
