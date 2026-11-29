// Runs the photo conversion in macOS's own JavaScript engine (jsc), outside the plugin.
//
// A plugin hook may compute for at most 10 seconds of its own time, and converting a large photo takes
// longer than that in the plugin runtime; a separate process is not counted against the hook.
//
// Build: deno bundle tools/convert-runner.ts -o bin/convert-runner.js
// Usage: jsc bin/convert-runner.js -- <bmp> <out.svg> <aspect> <zoom> <panX> <panY> <dim> <moving 0|1> [overview]
// Prints one JSON line: the result's size and colours, the clamped pan, the photo's size and the time taken.
import { convert, cropOf, decodeBmp, overview } from '../hooks/convert.ts'

const g = globalThis as unknown as {
  arguments: string[]
  readFile: (path: string, mode: string) => Uint8Array
  writeFile: (path: string, text: string) => void
  print: (text: string) => void
}
const [bmp = '', out = '', aspect = '1.6', zoom = '1', panX = '0', panY = '0', dim = '0.25', moving = '1', mode = ''] = g.arguments
const t0 = Date.now()
const bytes = g.readFile(bmp, 'binary')
let bin = ''
for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 32768)))
const src = decodeBmp(bin)
if (!src) {
  g.print(JSON.stringify({ error: 'not a BMP' }))
} else {
  if (mode === 'overview') {
    g.writeFile(out, overview(src, 160))
    g.print(JSON.stringify({ ok: true, srcW: src.width, srcH: src.height, ms: Date.now() - t0 }))
  } else {
  const frame = { aspect: Number(aspect), zoom: Number(zoom), panX: Number(panX), panY: Number(panY), dim: Number(dim) }
  const c = cropOf(src, frame)
  const result = convert(src, { ...frame, panX: c.panX, panY: c.panY }, moving === '1')
  if (result) g.writeFile(out, result.svg)
  g.print(JSON.stringify({
    ok: !!result, width: result?.width, height: result?.height, colours: result?.colours, layers: result?.layers, chars: result?.chars,
    panX: c.panX, panY: c.panY, srcW: src.width, srcH: src.height, ms: Date.now() - t0,
  }))
  }
}
