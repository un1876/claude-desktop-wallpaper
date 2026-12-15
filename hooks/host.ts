// The few steps that need the operating system: choosing a photo, decoding and resizing it, cropping
// the part Claude looks at, copying a file and moving files to the Trash.
//
// On macOS they use the Mac's own tools (osascript's file dialog, sips, cp, mv); on Windows, helpers/photo.ps1
// in Windows PowerShell 5.1 with System.Drawing, which every Windows 10 and 11 has. Paths are written with
// forward slashes on both, which Windows accepts.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Api = any

let home = ''
let windows = false

/**
 * Finds the platform and the home folder. Call it at `session.start`, before anything else here.
 *
 * @param $ - The plugin's engine interface.
 */
export async function hostInit($: Api): Promise<void> {
  const info = await $.session.info()
  windows = info.platform === 'windows'
  const raw = (windows ? await $.env.get('USERPROFILE') : undefined) ?? (await $.env.get('HOME')) ?? ''
  home = raw.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!home) {
    // the plugin lives under the home folder, at ~/.claude/plugins/... or a folder in it
    const root = String($.plugin.root).replace(/\\/g, '/')
    home = /^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\/Users\/[^/]+)/.exec(root)?.[1] ?? ''
  }
}

/** The home folder, with forward slashes; empty until {@link hostInit} ran. */
export const homeDir = (): string => home

/** Whether the photo steps can run here: macOS or Windows. */
export async function canMakeWallpapers($: Api): Promise<string | undefined> {
  const { platform } = await $.session.info()
  if (platform === 'macos' || platform === 'windows') return undefined
  return 'Making wallpapers needs macOS or Windows (a file dialog and an image decoder). Saved wallpapers still work here.'
}

// runs helpers/photo.ps1; -ExecutionPolicy Bypass lets an unsigned script run without changing the machine's policy
function ps($: Api, args: string[], timeoutMs = 60000) {
  return $.process.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${$.plugin.root}/helpers/photo.ps1`, ...args], { timeoutMs })
}

/**
 * Asks the person for a photo with the system's file dialog.
 *
 * @returns The photo's path, or an empty string if they cancelled.
 */
export async function pickPhoto($: Api): Promise<string> {
  // the platform is asked again here: a plugin uploaded to Claude may be started without session.start having
  // run hostInit, and then it would try the Mac dialog on Windows and read the failure as a cancel
  const { platform } = await $.session.info()
  if (platform === 'windows') windows = true
  const t0 = Date.now()
  // the dialog waits for the person, so the call may take minutes
  const run = windows
    ? await ps($, ['pick'], 600000)
    : await $.process.run(['osascript', '-e', 'POSIX path of (choose file of type {"public.image"} with prompt "Choose a photo for the background")'], { timeoutMs: 600000 })
  if (!windows) return run.exitCode === 0 ? run.stdout.trim() : ''
  // on Windows a cancel exits 0 with nothing printed after the person closed the dialog, so a failure, or an
  // empty answer sooner than anyone could press Cancel, is shown in the panel rather than read as "no photo
  // chosen" (12-15: the dialog never appeared on a new PC and nothing said why)
  const ms = Date.now() - t0
  const out = run.exitCode === 0 ? run.stdout.trim() : ''
  if (run.exitCode !== 0 || (!out && ms < 1500)) {
    const said = (run.stderr || run.stdout).trim().replace(/\s+/g, ' ').slice(0, 240)
    throw new Error(`the photo dialog did not open (${platform}, exit ${run.exitCode}, ${ms} ms, ${$.plugin.root}): ${said || 'no message'}`)
  }
  return out
}

/**
 * Decodes a photo into a BMP for the converter and a JPEG kept with the wallpaper, each at most 1600 px on
 * its long side.
 *
 * @returns Why it failed, or `undefined`.
 */
export async function preparePhoto($: Api, photo: string, bmp: string, jpg: string): Promise<string | undefined> {
  if (windows) {
    const run = await ps($, ['prep', photo, bmp, jpg])
    return run.exitCode === 0 ? undefined : (run.stderr.trim().split('\n')[0] ?? 'failed').slice(0, 200)
  }
  const conv = await $.process.run(['sips', '-Z', '1600', '-s', 'format', 'bmp', photo, '--out', bmp])
  if (conv.exitCode !== 0) return conv.stderr.slice(0, 200)
  await $.process.run(['sips', '-Z', '1600', '-s', 'format', 'jpeg', photo, '--out', jpg])
  return undefined
}

/** Whether photos can be cut out here: macOS only, with its Vision framework (macOS 14 or later). */
export const canCutOut = (): boolean => !windows

/**
 * Cuts the main subject out of a photo (helpers/cutout.js, macOS Vision) and saves it as a BMP that keeps the
 * transparency, at most `side` pixels on its long side.
 *
 * @param png - Where the full-size cut-out goes; `bmp` is made from it.
 * @returns Why it failed, or `undefined`.
 */
export async function cutOut($: Api, photo: string, png: string, bmp: string, side: number): Promise<string | undefined> {
  if (windows) return 'Cutting out a photo needs macOS.'
  const run = await $.process.run(['osascript', '-l', 'JavaScript', `${$.plugin.root}/helpers/cutout.js`, photo, png], { timeoutMs: 60000 })
  if (run.exitCode !== 0) {
    // osascript writes "…: execution error: Error: <message> (-2700)"
    const said = /Error: ([^(\n]+)/.exec(run.stderr)?.[1]?.trim()
    return said ?? 'The photo could not be cut out.'
  }
  return resizeCutOut($, png, bmp, side)
}

/**
 * Makes the BMP of a cut-out again at another size.
 *
 * @returns Why it failed, or `undefined`.
 */
export async function resizeCutOut($: Api, png: string, bmp: string, side: number): Promise<string | undefined> {
  const small = png.replace(/\.png$/, '') + '-small.png'
  const a = await $.process.run(['sips', '-Z', String(side), png, '--out', small])
  if (a.exitCode !== 0) return a.stderr.slice(0, 200)
  const b = await $.process.run(['sips', '-s', 'format', 'bmp', small, '--out', bmp])
  return b.exitCode === 0 ? undefined : b.stderr.slice(0, 200)
}

/**
 * Saves part of a BMP as a PNG at most 800 px on its long side, for Claude to look at.
 *
 * @param c - The part, in pixels of the BMP.
 */
export async function cropToPng($: Api, bmp: string, png: string, c: { sx: number; sy: number; sw: number; sh: number }): Promise<void> {
  const [x, y, w, h] = [c.sx, c.sy, c.sw, c.sh].map(v => String(Math.round(v)))
  if (windows) {
    await ps($, ['crop', bmp, png, x!, y!, w!, h!])
    return
  }
  await $.process.run(['sips', '-c', h, w, '--cropOffset', y, x, '-s', 'format', 'png', bmp, '--out', png])
  await $.process.run(['sips', '-Z', '800', png])
}

/** Copies a file, replacing what is there. */
export async function copyFile($: Api, from: string, to: string): Promise<void> {
  if (windows) await ps($, ['copy', from, to])
  else await $.process.run(['cp', '-f', from, to])
}

/**
 * The Claude app's window, in points (macOS): the frontmost one large enough to be the main window. The app
 * fills this whole window with the background, and reports no size of it to plugins.
 */
/**
 * The Claude window's drawing area, for fitting a wallpaper's shape to this screen: on macOS the window
 * ({@link windowSize}), on Windows its client area (helpers/photo.ps1 window).
 */
export async function screenSize($: Api): Promise<{ w: number; h: number } | undefined> {
  if (!windows) return windowSize($)
  const run = await ps($, ['window'], 15000)
  // the answer is the last line; PowerShell may print other records before it
  const m = /(?:^|\n)(\d+) (\d+)\s*$/.exec(run.stdout.trim())
  return run.exitCode === 0 && m ? { w: Number(m[1]), h: Number(m[2]) } : undefined
}

export async function windowSize($: Api): Promise<{ w: number; h: number } | undefined> {
  if (windows) return undefined
  const script = `ObjC.import("CoreGraphics")
const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0)))
const w = all.find(w => w.kCGWindowOwnerName === "Claude" && w.kCGWindowLayer === 0 && w.kCGWindowBounds.Height > 400)
w ? w.kCGWindowBounds.Width + " " + w.kCGWindowBounds.Height : ""`
  const run = await $.process.run(['osascript', '-l', 'JavaScript', '-e', script], { timeoutMs: 5000 })
  const m = /^(\d+)\S* (\d+)/.exec(run.stdout.trim())
  return run.exitCode === 0 && m ? { w: Number(m[1]), h: Number(m[2]) } : undefined
}

/**
 * Runs a script with the JavaScript engine that comes with macOS, shut off from the person's files, the network
 * and other programs: for drawing programs a model wrote. It can read nothing of theirs but the script itself,
 * write nothing, and is stopped after 30 seconds.
 *
 * @returns What it printed, or why it could not run, starting with `ERROR`.
 */
export async function runIsolated($: Api, script: string, work: string): Promise<string> {
  if (windows) return 'ERROR drawing programs need macOS; use the markers instead'
  const dir = `${work}/draw`
  await ensureFolder($, dir)
  await $.fs.write(`${dir}/draw.js`, script)
  const profile = '(version 1)(allow default)(deny network*)(deny file-write*)(deny process-fork)' +
    '(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/private/etc"))' +
    `(allow file-read-data (subpath "${dir}"))`
  const run = await $.process.run(['/usr/bin/sandbox-exec', '-p', profile, '/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc', `${dir}/draw.js`], { timeoutMs: 30000 }).catch(() => undefined)
  return run?.stdout || `ERROR ${run?.stderr.slice(0, 300) || 'it took too long'}`
}

/**
 * Runs helpers/convert.wasm outside Claude Code (helpers/convert.js): inside Claude Code 2.1.345 the plugin's
 * WebAssembly ran about 23 times slower on macOS and slower still on Windows, so one conversion outran the time a
 * handler may take and the engine unloaded the plugin (12-12).
 *
 * On macOS it runs in the JavaScript engine that comes with macOS (jsc), which may read only the plugin's helpers folder
 * folder and the photo, writes nothing, reaches no network and is stopped after 60 seconds. On Windows it runs in
 * Microsoft Edge with no window (helpers/convert.html), which every Windows 10 and 11 has, with a profile of its own
 * under the work folder; the page reads only the files the job names.
 *
 * @param job - What helpers/convert.js takes, without `wasm`.
 * @returns What it printed, parsed, or `{ error }` if it failed.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function convertOutside($: Api, job: Record<string, unknown> & { bmp: string }): Promise<any> {
  const bin = `${String($.plugin.root).replace(/\\/g, '/')}/helpers`
  if (windows) return convertInEdge($, bin, job)
  const q = (p: string) => JSON.stringify(p)
  const profile = '(version 1)(allow default)(deny network*)(deny file-write*)(deny process-fork)' +
    '(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/private/etc"))' +
    `(allow file-read-data (subpath ${q(bin)}) (literal ${q(job.bmp)}))`
  const run = await $.process.run(['/usr/bin/sandbox-exec', '-p', profile, '/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc', `${bin}/convert.js`, '--', JSON.stringify({ ...job, wasm: `${bin}/convert.wasm` })], { timeoutMs: 60000 }).catch(() => undefined)
  if (!run) return { error: 'The converter took too long.' }
  try {
    return JSON.parse(run.stdout)
  } catch {
    return { error: `The converter failed: ${(run.stderr || run.stdout).slice(0, 200) || `exit ${run.exitCode}`}` }
  }
}

// Microsoft Edge, where Windows installs it; null once looked for and not found
let edgePath: string | null | undefined
async function findEdge($: Api): Promise<string | undefined> {
  if (edgePath !== undefined) return edgePath ?? undefined
  // each name literal: the engine lists the variables a plugin reads
  const bases = [await $.env.get('ProgramFiles(x86)'), await $.env.get('ProgramFiles'), await $.env.get('LOCALAPPDATA')] as (string | undefined)[]
  for (const base of bases) {
    const path = base ? `${base.replace(/\\/g, '/')}/Microsoft/Edge/Application/msedge.exe` : ''
    if (path && (await $.fs.exists(path))) return (edgePath = path)
  }
  edgePath = null
  return undefined
}

// a local path as a file URL: C:/Users/a b/x → file:///C:/Users/a%20b/x
function fileUrl(path: string): string {
  const parts = path.replace(/\\/g, '/').replace(/^\/+/, '').split('/')
  return 'file:///' + parts.map((p, i) => (i === 0 && /^[A-Za-z]:$/.test(p) ? p : encodeURIComponent(p))).join('/')
}

// helpers/convert.html in Edge with no window: dump-dom prints the page once the conversion has written its result
// into it (--virtual-time-budget lets the page's asynchronous start finish first). Measured on Windows 12-13:
// about 3 s in all, Edge's start included
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function convertInEdge($: Api, bin: string, job: Record<string, unknown>): Promise<any> {
  const edge = await findEdge($)
  if (!edge) return { error: 'Making a wallpaper on Windows needs Microsoft Edge, which was not found.' }
  const url = `${fileUrl(`${bin}/convert.html`)}?job=${encodeURIComponent(JSON.stringify({ ...job, wasm: `${bin}/convert.wasm` }))}`
  const started = Date.now()
  // msedge.exe returns before the page is done, so helpers/photo.ps1 starts it and waits (its `edge` command)
  const work = `${home}/.claude/wallpapers/.work`
  const run = await ps($, ['edge', edge.replace(/\//g, '\\'), `${work}/edge`, url, `${work}/edge-out.html`], 90000).catch(() => undefined)
  if (!run) return { error: 'The converter took too long.' }
  const m = /<script type="application\/json" id="out">([\s\S]*?)<\/script>/.exec(run.stdout)
  try {
    const out = JSON.parse(m?.[1] ?? '')
    // the page's own clock runs on virtual time, so the time shown is measured here
    if (out.info) out.info.ms = Date.now() - started
    return out
  } catch {
    return { error: `The converter failed in Edge: ${(run.stderr || run.stdout).slice(0, 200) || `exit ${run.exitCode}`}` }
  }
}

/** Makes sure a folder exists. */
export async function ensureFolder($: Api, dir: string): Promise<void> {
  if (windows) {
    // writing a file makes its folders
    if (!(await $.fs.exists(dir))) await $.fs.write(`${dir}/.keep`, '')
  } else await $.process.run(['mkdir', '-p', dir])
}

/**
 * Moves files to the Trash (macOS) or the Recycle Bin (Windows), so a deleted wallpaper can be brought
 * back.
 *
 * @param files - Existing files, and a name for each in the Mac's Trash.
 */
export async function trash($: Api, files: { path: string; name: string }[]): Promise<void> {
  if (files.length === 0) return
  if (windows) {
    await ps($, ['trash', ...files.map(f => f.path)])
    return
  }
  for (const f of files) await $.process.run(['mv', '-f', f.path, `${home}/.Trash/${f.name}`])
}

/**
 * Keeps a cut-out as the image Claude looks at when designing from it: a PNG at most 800 px on its long side.
 *
 * @returns Why it failed, or `undefined`.
 */
export async function keepReference($: Api, cutPng: string, png: string): Promise<string | undefined> {
  if (windows) return 'Reference images need macOS.'
  const r = await $.process.run(['sips', '-Z', '800', cutPng, '--out', png])
  return r.exitCode === 0 ? undefined : r.stderr.slice(0, 200)
}

/**
 * Turns a BMP given as base64 text into a PNG (macOS), for a photo whose cut-out image was not kept.
 *
 * @returns Why it failed, or `undefined`.
 */
export async function pngFromBmp($: Api, base64: string, work: string, png: string): Promise<string | undefined> {
  if (windows) return 'Reference images need macOS.'
  await $.fs.write(`${work}/reference.b64`, base64)
  const a = await $.process.run(['base64', '-D', '-i', `${work}/reference.b64`, '-o', `${work}/reference.bmp`])
  if (a.exitCode !== 0) return a.stderr.slice(0, 200)
  const b = await $.process.run(['sips', '-s', 'format', 'png', `${work}/reference.bmp`, '--out', png])
  return b.exitCode === 0 ? undefined : b.stderr.slice(0, 200)
}
