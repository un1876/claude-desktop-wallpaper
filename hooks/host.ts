// The few steps that need the operating system: choosing a photo, decoding and resizing it, cropping
// the part Claude looks at, copying a file and moving files to the Trash.
//
// On macOS they use the Mac's own tools (osascript's file dialog, sips, cp, mv); on Windows, bin/photo.ps1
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

// runs bin/photo.ps1; -ExecutionPolicy Bypass lets an unsigned script run without changing the machine's policy
function ps($: Api, args: string[], timeoutMs = 60000) {
  return $.process.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${$.plugin.root}/bin/photo.ps1`, ...args], { timeoutMs })
}

/**
 * Asks the person for a photo with the system's file dialog.
 *
 * @returns The photo's path, or an empty string if they cancelled.
 */
export async function pickPhoto($: Api): Promise<string> {
  // the dialog waits for the person, so the call may take minutes
  const run = windows
    ? await ps($, ['pick'], 600000)
    : await $.process.run(['osascript', '-e', 'POSIX path of (choose file of type {"public.image"} with prompt "Choose a photo for the background")'], { timeoutMs: 600000 })
  return run.exitCode === 0 ? run.stdout.trim() : ''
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
