import type { Register, ThemeSetArgs, Timer } from 'claude-code'

// Your own picture behind the conversation in the Claude desktop app.
//
// The desktop app draws a backdrop from SVG alone and drops any picture
// embedded in one, so editor/index.html (opened by /wallpaper-edit) turns the
// picture into runs of colour and saves claude-wallpaper.svg to Downloads.
// This mod watches Downloads and applies a newly saved one by itself; /wallpaper
// applies one by hand. The picture is kept in the plugin's store and drawn
// once: the app reloads a backdrop with a flash each time it is drawn again.

const SCENE = 'wallpaper'
const MAX_CHARS = 131072 // one Svg
const MAX_TOTAL = 262144 // a whole backdrop, as measured on app 5.11492.5
const FILE_PATTERN = /^claude-wallpaper.*\.svg$/
const WATCH_MS = 1500
// With nothing applied yet, a file saved this recently still counts as new.
const FRESH_MS = 10 * 60 * 1000

const LOOK: ThemeSetArgs = {
  backdrop: { scene: SCENE, glass: { blur: 8, opacity: 0.6 } },
}

const NOTICE =
  'The Claude app can only draw backgrounds as SVG (vector shapes), so your photo shows as a pixel picture ' +
  'at a lower resolution than the original. The editor\'s "How it will look" preview matches what you see.'

// Module state: a reload starts it over and reads the store again.
let picture: string | undefined
let layers: string[] = []
let watcher: Timer | undefined
let busy = false

type Entry = { name: string; kind: string; mtimeMs: number }
type Api = {
  fs: { list: (path?: string) => Promise<ReadonlyArray<Entry>>; read: (path: string) => Promise<string> }
  store: { get: (key: string) => Promise<unknown>; set: (key: string, value: unknown) => Promise<void> }
  theme: { set: (look: ThemeSetArgs) => Promise<{ isDrawn: boolean; reason?: string }> }
  ui: { invalidate: (event: 'ui.render') => void; toast: (text: string) => void }
  process: { run: (argv: readonly string[]) => Promise<{ exitCode: number }> }
}

// The user's home, from where this plugin sits (it is installed under it).
function homeOf(root: string): string | undefined {
  const m = /^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/.exec(root)
  return m?.[1]
}

function joinPath(root: string, ...parts: string[]): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  return [root, ...parts].join(sep)
}

// The newest claude-wallpaper*.svg in the Downloads folder (browsers add " (1)" to repeats).
async function newestDownload($: Api, home: string): Promise<{ path: string; mtimeMs: number } | undefined> {
  const dir = joinPath(home, 'Downloads')
  let entries: ReadonlyArray<Entry>
  try {
    entries = await $.fs.list(dir)
  } catch {
    return undefined
  }
  const hits = entries.filter(e => e.kind === 'file' && FILE_PATTERN.test(e.name)).sort((a, b) => b.mtimeMs - a.mtimeMs)
  return hits[0] ? { path: joinPath(dir, hits[0].name), mtimeMs: hits[0].mtimeMs } : undefined
}

// Removes every claude-wallpaper*.svg from Downloads once one has been applied:
// the picture is kept in the plugin's store, so the files are not needed, and
// each save would otherwise leave another copy ("claude-wallpaper-2.svg", ...).
// Only files by that name in Downloads are touched, never a path given by hand.
async function clearDownloads($: Api, home: string): Promise<void> {
  const dir = joinPath(home, 'Downloads')
  let entries: ReadonlyArray<Entry>
  try {
    entries = await $.fs.list(dir)
  } catch {
    return
  }
  const windows = /^[A-Za-z]:\\/.test(home)
  for (const e of entries) {
    if (e.kind !== 'file' || !FILE_PATTERN.test(e.name)) continue
    const path = joinPath(dir, e.name)
    try {
      await $.process.run(windows ? ['cmd', '/c', 'del', '/q', path] : ['rm', '-f', path])
    } catch {
      // Leave it: the background is applied either way.
    }
  }
}

// The layers to draw: a layered file (from the editor, for a sharper picture)
// wraps its layers as <svg data-layer="N"> children; a plain SVG is one layer.
function layersOf(svg: string): string[] {
  const nested = svg.match(/<svg data-layer="\d+"[\s\S]*?<\/svg>/g)
  return nested && nested.length > 0 ? nested : [svg]
}

function sizeOf(svg: string): string {
  const m = /viewBox="0 0 (\d+) (\d+)"/.exec(svg)
  return m ? `${m[1]}×${m[2]}` : '?'
}

// Why the file can't be a wallpaper, or undefined when it can.
function problemWith(svg: string): string | undefined {
  if (!svg.startsWith('<svg')) return "This isn't an SVG saved by the editor."
  if (svg.length > MAX_TOTAL) return `The picture is too large (${svg.length.toLocaleString('en-US')} characters; the limit is 262,144). Save it again from the editor.`
  if (layersOf(svg).some(l => l.length > MAX_CHARS)) return 'One layer of the picture is over 131,072 characters. Save it again from the editor.'
  if (/<image|<foreignObject|<script/i.test(svg)) return "This SVG holds things the app won't draw (embedded pictures or scripts). Use a file saved by the editor."
  return undefined
}

// Reads, checks, keeps and draws one file; answers the line to show. A file
// found in Downloads (home given) is removed once the picture is kept.
async function applyFile($: Api, path: string, mtimeMs?: number, home?: string): Promise<string> {
  let svg: string
  try {
    svg = (await $.fs.read(path)).trim()
  } catch {
    return `Couldn't read the file: ${path}`
  }
  const problem = problemWith(svg)
  if (problem) return problem
  picture = svg
  layers = layersOf(svg)
  await $.store.set('svg', svg)
  if (mtimeMs !== undefined) await $.store.set('appliedMtime', mtimeMs)
  if (home) await clearDownloads($, home)
  const set = await $.theme.set(LOOK)
  $.ui.invalidate('ui.render')
  if (!set.isDrawn) return `Saved, but not drawn right now: ${set.reason ?? ''}`
  return `Background updated (${sizeOf(svg)} pixel picture). Note: ${NOTICE}`
}

// One look at Downloads: applies a claude-wallpaper*.svg saved since the last one applied.
async function checkDownloads($: Api, home: string): Promise<void> {
  if (busy) return
  busy = true
  try {
    const found = await newestDownload($, home)
    if (!found) return
    const last = await $.store.get('appliedMtime')
    const isNew = typeof last === 'number' ? found.mtimeMs > last : Date.now() - found.mtimeMs < FRESH_MS
    if (!isNew) return
    $.ui.toast(await applyFile($, found.path, found.mtimeMs, home))
  } finally {
    busy = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'wallpaper-edit', description: 'Open the wallpaper editor in your browser' })
    await $.command.register({ name: 'wallpaper', description: 'Use the picture saved from the editor as the background', argumentHint: '[path to claude-wallpaper.svg]' })
    await $.command.register({ name: 'wallpaper-off', description: 'Take the wallpaper off' })
    const stored = await $.store.get('svg')
    picture = typeof stored === 'string' ? stored : undefined
    layers = picture ? layersOf(picture) : []
    if (picture) await $.theme.set(LOOK)

    // Watch Downloads, so saving in the editor is all it takes.
    const home = homeOf($.plugin.root)
    watcher?.cancel()
    watcher = home ? $.clock.every(WATCH_MS, () => void checkDownloads($, home)) : undefined
    return next(e)
  })

  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if (e.props.plugin !== $.plugin.name || e.props.scene !== SCENE) return next(e)
    if (e.surface !== 'desktop' && e.surface !== 'mobile') return next(e)
    if (!picture || layers.length === 0) return next(e)
    const { Box, Svg } = $.ui.resolve(e)
    // Layers stack in paint order, the first holding the ground.
    return (
      <Box width="100%" height="100%" overflow="hidden">
        {layers.map((source, k) => (
          <Svg source={source} alt={k === 0 ? 'Your wallpaper' : 'More of the same picture'} />
        ))}
      </Box>
    )
  })

  on('command.run', { command: 'wallpaper-edit' }, async $ => {
    const editor = joinPath($.plugin.root, 'editor', 'index.html')
    const windows = /^[A-Za-z]:\\/.test($.plugin.root)
    const argv = windows ? ['cmd', '/c', 'start', '""', editor] : /^\/Users\//.test($.plugin.root) ? ['open', editor] : ['xdg-open', editor]
    try {
      const { exitCode } = await $.process.run(argv)
      if (exitCode === 0) return { text: 'Opened the editor in your browser. Frame your photo and press "Save background"; the background changes within a few seconds.' }
    } catch {
      // fall through to the path
    }
    return { text: `Couldn't open the editor. Open this file in your browser: ${editor}` }
  })

  on('command.run', { command: 'wallpaper' }, async ($, e) => {
    const home = homeOf($.plugin.root)
    let path = e.args.trim()
    if (path.startsWith('~') && home) path = home + path.slice(1)
    if (path) return { text: await applyFile($, path) }
    const found = home ? await newestDownload($, home) : undefined
    if (!found) return { text: "Couldn't find claude-wallpaper.svg in your Downloads folder. Run /wallpaper <path to the file>." }
    return { text: await applyFile($, found.path, found.mtimeMs, home) }
  })

  on('command.run', { command: 'wallpaper-off' }, async $ => {
    picture = undefined
    layers = []
    await $.store.delete('svg')
    const cleared = await $.theme.clear()
    return { text: cleared.isDrawn ? 'Background turned off.' : cleared.reason }
  })
}
