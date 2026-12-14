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
//          { wasm, bmp, op: 'convert', frame, moving, room? }  → { info, result? }  (as convert.ts convertPhoto)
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

function run() {
  const x = open()
  const f = job.frame
  if (job.op === 'overview') return typeof x === 'string' ? { error: x } : { svg: svgAt(x, x.overview(job.width)) }
  if (typeof x === 'string') return { info: { panX: f.panX, panY: f.panY, srcW: 0, srcH: 0, ms: 0, error: x } }
  if (job.room) x.budget(job.room.layer, job.room.total)
  const n = x.convert(f.aspect, f.zoom, f.panX, f.panY, f.dim, job.moving ? 1 : 0)
  const info = { panX: x.panX(), panY: x.panY(), srcW: x.width(), srcH: x.height(), ms: Date.now() - t0 }
  if (n === 0) return { info }
  const svg = svgAt(x, n)
  return { info, result: { svg, width: x.resultWidth(), height: x.resultHeight(), colours: x.resultColours(), layers: x.resultLayers(), chars: svg.length } }
}

try {
  print(JSON.stringify(run()))
} catch (err) {
  print(JSON.stringify({ error: String(err && err.message || err) }))
}
