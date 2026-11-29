import type { Register, ThemeSetArgs } from 'claude-code'
import { cropOf, type Converted, type Frame } from './convert'
import { withMotion, type Effect, type Region } from './motion'
import { layersOf, MAX_CHARS, problemWith, thumbnail, thumbs, withGlass } from './pictures'

// Your own photo behind the conversation in the Claude desktop app, still or moving.
//
// `/wallpaper` opens the Wallpapers panel. Its home screen is the library of saved wallpapers; "+ New
// wallpaper" and Edit open the editor in the same panel. The editor picks a photo with the Mac's file
// dialog, decodes it with `sips` and redraws it as runs of colour in JavaScriptCore
// (bin/convert-runner.js). With Motion on, Claude reads the photo once (the `wallpaper_analysis` tool) and
// a small chat in the panel turns that reading into motion, which can be tried on the background before
// it is saved.
//
// The app draws a background from SVG alone and animates it only as one bare Svg, so a moving wallpaper is
// one layer (see pictures.ts for the limits and motion.ts for why motion comes in gusts).

const SCENE = 'wallpaper'
const TOOL = 'wallpaper_motion'

let picture: string | undefined

const ASK = (frame: string): string =>
  `[desktop-wallpaper] A wallpaper in the Wallpapers panel has motion on. Look at the picture ${frame} (the framed wallpaper) and call the wallpaper_analysis tool ` +
  'with 3-7 short English sentences a person can check, one per part of the picture that could move or matters for motion ' +
  '(what it is and where, e.g. "Her hair tips fall to the right of her face."), each with its region as fractions of the picture ' +
  '(x, y, w, h from the top-left), its tone (light, dark or any: which colours belong to it) and the motion kinds that would suit it. ' +
  'Do not ask the person anything and do not add motion yourself: they read your analysis and choose the motion with the chat in the Wallpapers panel. ' +
  'After the tool call, say in one short Korean line that the analysis is in the panel.'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Api = Parameters<Parameters<Register>[0]>[0] extends never ? never : any

// working files go outside the plugin's own folder: a write inside it reloads the plugin, which would
// drop the wallpaper being edited and blank the background
function workDir(root: string): string {
  const home = /^(\/Users\/[^/]+|\/home\/[^/]+)/.exec(root)?.[1] ?? root
  return `${home}/.claude/wallpapers/.work`
}

/** The wallpaper open in the editor. Lives only in memory until it is saved. */
type Edit = {
  /** Id of the saved wallpaper being edited; absent for a new one. */
  entryId?: string
  name?: string
  /** The photo file it was loaded from. */
  path: string
  /** Size of the decoded photo in pixels (at most 1600 on the long side). */
  srcW: number
  srcH: number
  frame: Frame
  moving: boolean
  /** Glass behind the chat: blur in app pixels and shade from 0 to 1. */
  gblur: number
  gop: number
  /** The converted picture, a light copy of it for the panel, and how long the conversion took. */
  result?: Converted
  preview?: string
  ms?: number
  /** Why there is no result, when there is none. */
  note?: string
  /** Bumped on each conversion so the panel draws the new preview instead of keeping the old one. */
  rev: number
  /** The whole photo, small, and the size in cells of the map drawn from it. */
  overview?: string
  grid?: { cols: number; rows: number }
  /** Claude's reading of the photo, and the person's corrected version of it when they changed it. */
  analysis?: Part[]
  analysisText?: string
  analysing?: boolean
  /** The motion chosen so far, the chat about it, and a suggested change waiting for "Try it". */
  effects?: Effect[]
  chat?: Line[]
  proposal?: Effect[]
  thinking?: boolean
  /** The request filled into the chat box from the analysis. */
  draft?: string
  drafting?: boolean
}
let edit: Edit | undefined
const JSC = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc'

async function reconvert($: Api, e: Edit): Promise<void> {
  const w = workDir($.plugin.root)
  const f = e.frame
  const run = await $.process.run([JSC, `${$.plugin.root}/bin/convert-runner.js`, '--', `${w}/edit.bmp`, `${w}/edit.svg`,
    String(f.aspect), String(f.zoom), String(f.panX), String(f.panY), String(f.dim), e.moving ? '1' : '0'], { timeoutMs: 120000 })
  let info: { ok?: boolean; width?: number; height?: number; colours?: number; layers?: number; chars?: number; panX?: number; panY?: number; srcW?: number; srcH?: number; ms?: number; error?: string } = {}
  try { info = JSON.parse(run.stdout.trim().split('\n').pop() ?? '{}') } catch { info = { error: run.stderr.slice(0, 200) || 'no answer' } }
  e.frame = { ...f, panX: info.panX ?? f.panX, panY: info.panY ?? f.panY }
  if (info.srcW) { e.srcW = info.srcW; e.srcH = info.srcH ?? e.srcH }
  e.ms = info.ms
  if (info.ok) {
    const svg = (await $.fs.read(`${w}/edit.svg`)).trim()
    e.result = { svg, width: info.width ?? 0, height: info.height ?? 0, colours: info.colours ?? 0, layers: info.layers ?? 1, chars: svg.length }
    // the surface keeps an Svg it has drawn under the same key, so the key changes with each result
    e.preview = thumbnail(svg, 160)
    e.rev += 1
    e.note = undefined
  } else {
    e.result = undefined
    e.note = info.error ?? 'This photo is too detailed to convert. Zoom in or pick another.'
  }
}

// loads a photo into the editor with the given settings (editing a saved wallpaper) or the defaults
async function loadPhoto($: Api, path: string, base: Partial<Edit> = {}): Promise<string> {
  const w = workDir($.plugin.root)
  const bmp = `${w}/edit.bmp`
  const conv = await $.process.run(['sips', '-Z', '1600', '-s', 'format', 'bmp', path, '--out', bmp])
  if (conv.exitCode !== 0) return `Couldn't read that photo: ${conv.stderr.slice(0, 200)}`
  // kept with the wallpaper so Edit can reopen it later
  await $.process.run(['sips', '-Z', '1600', '-s', 'format', 'jpeg', path, '--out', `${w}/edit-photo.jpg`])
  const ov = await $.process.run([JSC, `${$.plugin.root}/bin/convert-runner.js`, '--', bmp, `${w}/overview.svg`, '1', '1', '0', '0', '0', '0', 'overview'], { timeoutMs: 60000 })
  const overviewSvg = ov.exitCode === 0 ? (await $.fs.read(`${w}/overview.svg`)).trim() : undefined
  const e: Edit = {
    path, srcW: 0, srcH: 0, overview: overviewSvg,
    frame: { aspect: 1.6, zoom: 1, panX: 0, panY: 0, dim: 0.25 }, moving: true, gblur: 8, gop: 0.6, rev: 0,
    ...base,
  }
  await reconvert($, e)
  if (overviewSvg && e.srcW) {
    // a cell is about twice as tall as it is wide
    const cols = 44, rows = Math.max(6, Math.round((cols * e.srcH) / e.srcW / 2))
    e.grid = { cols, rows }
  }
  edit = e
  $.ui.invalidate('ui.render')
  return e.result ? `Photo loaded (${e.ms ?? 0} ms).` : (e.note ?? 'Not converted.')
}

async function choosePhoto($: Api, given?: string): Promise<string> {
  // the editor needs the Mac's file dialog, sips and JavaScriptCore
  if (!/^\/Users\//.test($.plugin.root)) return 'Making wallpapers needs macOS (the Mac\'s file dialog, sips and JavaScriptCore).'
  const pick = given ? { exitCode: 0, stdout: given, stderr: '' } : await $.process.run(['osascript', '-e', 'POSIX path of (choose file of type {"public.image"} with prompt "Choose a photo for the background")'], { timeoutMs: 600000 })
  const path = pick.stdout.trim()
  if (pick.exitCode !== 0 || !path) return 'No photo chosen.'
  return loadPhoto($, path)
}

// reopens a saved wallpaper in the editor with the photo and settings it was made with
async function editEntry($: Api, home: string, id: string): Promise<string> {
  const entry = (await listEntries($, home)).find(x => x.id === id)
  if (!entry) return 'That wallpaper is gone.'
  if (!entry.photo) return `${entry.name} was made before photos were kept, so it can't be edited. Make it again with + New wallpaper.`
  const s0 = entry.settings
  return loadPhoto($, `${libDir(home)}/${entry.photo}`, {
    entryId: entry.id, name: entry.name, analysis: entry.analysis, analysisText: entry.analysisText, effects: entry.effects,
    ...(s0 ? { frame: s0.frame, gblur: s0.gblur, gop: s0.gop, moving: s0.moving } : {}),
  })
}

// saves the editor's picture over the wallpaper being edited, or as a new one
async function saveEdit($: Api, home: string, asNew = false): Promise<string> {
  const e = edit
  if (!e?.result) return 'Nothing to save.'
  const svg = e.result.svg.replace(/^<svg /, `<svg data-glass="${e.gblur} ${e.gop}" `)
  const entries = await listEntries($, home)
  const old = !asNew && e.entryId ? entries.find(x => x.id === e.entryId) : undefined
  const id = old?.id ?? String(Date.now())
  const settings: Settings = { frame: e.frame, gblur: e.gblur, gop: e.gop, moving: e.moving }
  // a still wallpaper drops its motion
  const effects = e.moving ? (e.effects ?? old?.effects ?? []) : []
  const entry: Entry = { id, name: e.name?.trim() || old?.name || `Wallpaper ${entries.length + 1}`, effects, photo: `${id}.photo.jpg`, settings, analysis: e.analysis ?? old?.analysis, analysisText: e.analysisText ?? old?.analysisText }
  await $.process.run(['cp', '-f', `${workDir($.plugin.root)}/edit-photo.jpg`, `${libDir(home)}/${id}.photo.jpg`])
  await saveEntry($, home, entry, svg)
  thumbs.delete(id)
  beforePreview = undefined
  const line = await useEntry($, home, id)
  edit = undefined
  return line
}

// The chat in the editor runs on a text-only model (the plugin's model call takes no pictures), so it
// works from Claude's analysis of the photo: what each part is, where, and which colours belong to it.
type Line = { who: 'you' | 'claude'; text: string }

const CHAT_SYSTEM = [
  'You help someone choose motion for their wallpaper in the Claude desktop app. You cannot see the picture: you have',
  'an analysis of it written by someone who could (its parts, each with a region as fractions x, y, w, h from the',
  'top-left, the colours that belong to it, and motion ideas). Motion kinds: shimmer (light glinting on water), twinkle',
  '(stars or small lights; it pulses the small bright spots already there), drift (soft mist or clouds sliding), flicker',
  '(a glow that wavers), petals (petals or leaves blown across, right to left), gust (a bright band of wind over grass),',
  'sway (moves the real parts of the picture in the wind: flowers, grass, hair, a hem; tone light/dark/any picks which',
  'colours in the region move; pivot bottom for things held at the bottom like flowers, top for hair or a hem).',
  'Strength: subtle, normal or strong. At most 6 effects; they move together in short gusts to spare the computer.',
  'Motion only moves or lights what is already in the picture: it cannot add anything new (an animal, a person, an',
  'object, text). When asked to add something, say plainly that it cannot be added, give no JSON block for it, and',
  'suggest moving a part that is already there instead.',
  'Reply briefly in the language the person writes in. When the person asks for a change, or agrees to a suggestion,',
  'end your reply with the complete new list of effects as JSON in a fenced block: ```json {"effects":[{"kind":"sway",',
  '"region":{"x":0,"y":0,"w":1,"h":1},"tone":"dark","pivot":"top","strength":"normal","color":"#ffffff"}]}``` (color',
  'optional). Use regions from the analysis, adjusted when asked. Only the block changes anything, and the person',
  'still presses Apply.',
].join(' ')

// one turn of the motion chat; a reply may end with a ```json {"effects": [...]}``` block, which becomes
// the suggestion shown with "Try it on the background"
async function chatSend($: Api, e: Edit, text: string): Promise<void> {
  const log = (e.chat ??= [])
  log.push({ who: 'you', text })
  e.thinking = true
  $.ui.invalidate('ui.render')
  const context = `${contextOf(e)}\n\nMotion chosen so far:\n${JSON.stringify(e.effects ?? [])}`
  const talk = log.slice(-12).map(l => `${l.who === 'you' ? 'Person' : 'You'}: ${l.text}`).join('\n')
  let reply: string
  try {
    const r = (await $.model.complete({ model: 'haiku', system: CHAT_SYSTEM, prompt: `${context}\n\nConversation:\n${talk}\n\nYou:`, maxTokens: 900, timeoutMs: 60000 })) as unknown as { isAnswered?: boolean; text?: string; reason?: string }
    reply = r.isAnswered && r.text ? r.text : `(No answer: ${r.reason ?? 'unknown'})`
  } catch (err) {
    reply = `(No answer: ${err instanceof Error ? err.message : String(err)})`
  }
  const block = /```json\s*([\s\S]*?)```/.exec(reply)
  if (block) {
    try {
      const list = (JSON.parse(block[1] ?? '{}') as { effects?: Effect[] }).effects
      if (Array.isArray(list)) e.proposal = list.slice(0, 6)
    } catch {
      // a block that isn't JSON changes nothing
    }
    reply = reply.replace(block[0], '').trim()
  }
  log.push({ who: 'claude', text: reply || 'Here is the change.' })
  e.thinking = false
  $.ui.invalidate('ui.render')
}

// the reading shown in the editor: the person's corrected text, else Claude's sentences as lines
function readingOf(e: Edit): string {
  return e.analysisText ?? (e.analysis ?? []).map(p => `- ${p.text}`).join('\n')
}

// what the chat works from: Claude's parts with their regions, then the person's corrections, which win
function contextOf(e: Edit): string {
  const corrected = e.analysisText !== undefined && e.analysisText.trim() !== (e.analysis ?? []).map(p => `- ${p.text}`).join('\n').trim()
  return `Analysis of the picture (parts with regions):\n${JSON.stringify(e.analysis ?? [])}` +
    (corrected ? `\n\nThe person corrected that reading to this; it wins over the analysis above. Parts they added or moved have no region yet: estimate one from their words and the regions above:\n${e.analysisText}` : '')
}

// writes a suggested request from the analysis into the chat box, to send as is or change first
async function draftSuggestion($: Api, e: Edit): Promise<void> {
  e.drafting = true
  $.ui.invalidate('ui.render')
  try {
    const r = (await $.model.complete({
      model: 'haiku',
      system: 'You write, in English, what a person could ask to animate their wallpaper, from an analysis of the picture. ' +
        'Write 2-4 short lines in the first person, each about one part, naming the part plainly and how it should move ' +
        '(gently glinting, swaying in the wind, drifting mist, petals blowing, twinkling...) and how strongly. ' +
        'Leave out parts whose ideas say keep still. Reply with the lines only.',
      prompt: contextOf(e),
      maxTokens: 300,
      timeoutMs: 30000,
    })) as unknown as { isAnswered?: boolean; text?: string }
    if (r.isAnswered && r.text && !e.draft) e.draft = r.text.trim()
  } catch {
    // no suggestion: the box stays empty
  }
  e.drafting = false
  $.ui.invalidate('ui.render')
}

// shows the editor's picture with its motion on the real background before it is saved; what was there
// before comes back on Back or Cancel
let beforePreview: string | undefined
async function previewEdit($: Api, e: Edit): Promise<void> {
  if (!e.result) return
  const still = e.result.svg.replace(/^<svg /, `<svg data-glass="${e.gblur} ${e.gop}" `)
  const svg = e.moving && e.effects?.length ? withMotion(still, e.effects) : still
  const log = (e.chat ??= [])
  if (problemWith(svg)) {
    log.push({ who: 'claude', text: `That motion does not fit (${svg.length.toLocaleString('en-US')} of ${MAX_CHARS.toLocaleString('en-US')} characters). Ask for fewer effects or smaller areas.` })
  } else {
    if (beforePreview === undefined) beforePreview = picture ?? ''
    picture = svg
    await $.theme.set(lookOf(svg))
    log.push({ who: 'claude', text: `It is on your background now (not saved yet; chat glass: blur ${e.gblur} px, shade ${Math.round(e.gop * 100)}%). Tell me what to change, or press Save.` })
  }
  $.ui.invalidate('ui.render')
}

async function endPreview($: Api): Promise<void> {
  if (beforePreview === undefined) return
  picture = beforePreview || undefined
  beforePreview = undefined
  if (picture) await $.theme.set(lookOf(picture))
  $.ui.invalidate('ui.render')
}

// sends the photo as it is framed now to Claude for an analysis
async function analyseEdit($: Api, e: Edit): Promise<string> {
  const c = cropOf({ width: e.srcW, height: e.srcH, rgba: new Uint8Array(0) }, e.frame)
  const bmp = `${workDir($.plugin.root)}/edit.bmp`
  const png = `${workDir($.plugin.root)}/frame.png`
  await $.process.run(['sips', '-c', String(Math.round(c.sh)), String(Math.round(c.sw)), '--cropOffset', String(Math.round(c.sy)), String(Math.round(c.sx)), '-s', 'format', 'png', bmp, '--out', png])
  await $.process.run(['sips', '-Z', '800', png])
  e.analysing = true
  void $.prompt.submit({ text: ASK(png) })
  return 'Asked Claude to look at the photo.'
}

/** How a saved wallpaper was framed, so Edit can reopen it the same way. */
type Settings = { frame: Frame; gblur: number; gop: number; moving: boolean }

/** One part of the photo as Claude read it: a sentence, its area, its colours and the motion that suits it. */
type Part = { text: string; region: Region; tone?: string; ideas?: string[] }

/**
 * A saved wallpaper, kept in ~/.claude/wallpapers as `<id>.json` beside `<id>.svg` (the still picture with
 * its glass setting) and `<id>.photo.jpg` (the photo it was made from).
 */
type Entry = {
  id: string
  name: string
  effects: Effect[]
  /** File name of the kept photo; absent for wallpapers made before photos were kept. */
  photo?: string
  settings?: Settings
  analysis?: Part[]
  analysisText?: string
}

const libDir = (home: string): string => `${home}/.claude/wallpapers`

async function listEntries($: Api, home: string): Promise<Entry[]> {
  let names: string[] = []
  try {
    names = (await $.fs.list(libDir(home))).map((f: { name: string }) => f.name)
  } catch {
    return []
  }
  const out: Entry[] = []
  for (const n of names.filter(n => n.endsWith('.json')).sort()) {
    try {
      out.push(JSON.parse(await $.fs.read(`${libDir(home)}/${n}`)) as Entry)
    } catch {
      // a broken entry is left out of the list
    }
  }
  return out
}

async function saveEntry($: Api, home: string, entry: Entry, svg?: string): Promise<void> {
  await $.process.run(['mkdir', '-p', libDir(home)])
  if (svg !== undefined) await $.fs.write(`${libDir(home)}/${entry.id}.svg`, svg)
  await $.fs.write(`${libDir(home)}/${entry.id}.json`, JSON.stringify(entry))
}

// the whole-photo map with the frame outlined and the rest dimmed
function mapWithFrame(e: Edit): string | undefined {
  if (!e.overview || !e.srcW) return undefined
  const m = /viewBox="0 0 (\d+) (\d+)"/.exec(e.overview)
  const W = Number(m?.[1] ?? 160), H = Number(m?.[2] ?? 100)
  const c = cropOf({ width: e.srcW, height: e.srcH, rgba: new Uint8Array(0) }, e.frame)
  const x = (c.sx / e.srcW) * W, y = (c.sy / e.srcH) * H, w = (c.sw / e.srcW) * W, h = (c.sh / e.srcH) * H
  const f = (n: number) => n.toFixed(1)
  const end = e.overview.lastIndexOf('</svg>')
  return e.overview.slice(0, end) +
    `<path fill="#000" fill-opacity=".45" fill-rule="evenodd" d="M0 0H${W}V${H}H0Z M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}Z"/>` +
    `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="none" stroke="#fff" stroke-width="1"/>` + e.overview.slice(end)
}

// the frame in fractions of the whole photo, for the drag area
function frameBox(e: Edit): { x: number; y: number; w: number; h: number } {
  const c = cropOf({ width: e.srcW, height: e.srcH, rgba: new Uint8Array(0) }, e.frame)
  return { x: c.sx / e.srcW, y: c.sy / e.srcH, w: c.sw / e.srcW, h: c.sh / e.srcH }
}

// moves a wallpaper's files to the Trash rather than deleting them, so a slip can be undone in the Finder
let confirmDelete: string | undefined
async function deleteEntry($: Api, home: string, id: string): Promise<void> {
  const trash = `${home}/.Trash`
  for (const ext of ['svg', 'json', 'photo.jpg']) {
    const from = `${libDir(home)}/${id}.${ext}`
    if (await $.fs.exists(from)) await $.process.run(['mv', '-f', from, `${trash}/wallpaper-${id}.${ext}`])
  }
  thumbs.delete(id)
  if ((await $.store.get('current')) === id) await $.store.delete('current')
  if (edit?.entryId === id) edit = undefined
}

// puts a saved wallpaper (its picture with its motion) on the background
async function useEntry($: Api, home: string, id: string): Promise<string> {
  const entry = (await listEntries($, home)).find(e => e.id === id)
  if (!entry) return 'That wallpaper is gone.'
  const base = (await $.fs.read(`${libDir(home)}/${id}.svg`)).trim()
  const svg = entry.effects.length > 0 ? withMotion(base, entry.effects) : base
  const problem = problemWith(svg)
  if (problem) return problem
  await $.fs.write(`${workDir($.plugin.root)}/base.svg`, base)
  picture = svg
  await $.store.set('svg', svg)
  await $.store.set('current', id)
  await $.theme.set(lookOf(svg))
  $.ui.invalidate('ui.render')
  return `Now showing ${entry.name}.`
}

// the theme for a picture, with the glass behind the chat saved on it as data-glass="<blur px> <shade 0-1>"
function lookOf(svg: string): ThemeSetArgs {
  const m = /^<svg[^>]*\sdata-glass="([\d.]+) ([\d.]+)"/.exec(svg)
  const blur = m ? Math.min(64, Number(m[1])) : 8
  const opacity = m ? Math.min(1, Number(m[2])) : 0.6
  // always numbers: the app treats glass: false as its default glass, not as none
  return { backdrop: { scene: SCENE, glass: { blur, opacity } } }
}

// the Wallpapers panel: the editor while a wallpaper is open, else the library
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function drawPane($: Api, e: any): Promise<any> {
  // sizes follow the pane's width in cells so a narrow pane cuts nothing off
  const body = Math.max(24, Number(e.props?.bodyColumns) || 80)
  const wide = body >= 96
  const half = wide ? Math.floor((body - 4) / 2) : body - 2
  const sliderW = Math.max(16, Math.min(48, half))
  const cardW = Math.max(18, Math.min(30, Math.floor((body - 4) / (body >= 70 ? 3 : 2))))
    const ui = $.ui.resolve(e)
    const { Box, Text, Button, Select, Client, Input } = ui
    // only the desktop and mobile surfaces draw pictures
    const Svg = 'Svg' in ui ? ui.Svg : undefined
    const home = /^(\/Users\/[^/]+|\/home\/[^/]+)/.exec($.plugin.root)?.[1]
    const entries = home ? await listEntries($, home) : []
    const current = await $.store.get('current')
    const cards = []
    for (const entry of entries) {
      let thumb = thumbs.get(entry.id)
      if (!thumb && home) {
        thumb = thumbnail(await $.fs.read(`${libDir(home)}/${entry.id}.svg`))
        thumbs.set(entry.id, thumb)
      }
      const isCurrent = entry.id === current
      cards.push(
        <Box key={entry.id} flexDirection="column" gap={1} width={cardW}>
          {thumb && Svg ? <Svg source={thumb} alt={entry.name} /> : null}
          <Button key={`use-${entry.id}`} variant={isCurrent ? 'primary' : undefined} onPress={async () => {
            const line = home ? await useEntry($, home, entry.id) : ''
            $.ui.invalidate('ui.render')
            void line
          }}>{`${isCurrent ? '● ' : ''}${entry.name}${entry.effects.length > 0 ? ' · moving' : ''}`}</Button>
          <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Button key={`edit-${entry.id}`} onPress={async () => {
            let line: string
            try { line = home ? await editEntry($, home, entry.id) : '' } catch (err) { line = `Failed: ${err instanceof Error ? err.message : String(err)}` }
            await $.store.set('chooseNote', { at: Date.now(), line })
            $.ui.invalidate('ui.render')
          }}>Edit</Button>
          {confirmDelete === entry.id ? (
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              <Text color="warning">Delete?</Text>
              <Button key={`del-yes-${entry.id}`} onPress={async () => { if (home) await deleteEntry($, home, entry.id); confirmDelete = undefined; $.ui.invalidate('ui.render') }}>Delete</Button>
              <Button key={`del-no-${entry.id}`} onPress={() => { confirmDelete = undefined; $.ui.invalidate('ui.render') }}>Keep</Button>
            </Box>
          ) : (
            <Button key={`del-${entry.id}`} onPress={() => { confirmDelete = entry.id; $.ui.invalidate('ui.render') }}>🗑</Button>
          )}
          </Box>
        </Box>,
      )
    }
    // a problem (a photo that would not load, a wallpaper that cannot be edited) shows for two minutes
    const note = (await $.store.get('chooseNote')) as { at?: number; line?: string } | undefined
    const problem = note?.line && Date.now() - (note.at ?? 0) < 120000 && !/^Photo loaded|^No photo chosen|^Asked Claude/.test(note.line) ? note.line : undefined
    const e2 = edit
    const press = (f: () => void) => async () => { if (edit) { f(); await reconvert($, edit) }; $.ui.invalidate('ui.render') }
    const opt = (pairs: [string, string][]) => pairs.map(([value, label]) => ({ value, label }))
    const editor = e2 ? (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={2} flexWrap="wrap">
          <Button key="back" onPress={async () => { edit = undefined; await endPreview($); $.ui.invalidate('ui.render') }}>← Back</Button>
          <Text bold>{e2.entryId ? `Edit · ${e2.name ?? ''}` : 'New wallpaper'}</Text>
        </Box>
        <Input key="new-name" label="Name" placeholder="e.g. Flowers in the wind" value={e2.name ?? ''} submitLabel="Set" onInput={(v: string) => { e2.name = v }} onSubmit={(v: string) => { e2.name = v; $.ui.invalidate('ui.render') }} />
        <Box flexDirection="row" gap={2} flexWrap="wrap">
          <Box flexDirection="column" gap={1}>
            <Text dimColor>Whole photo · drag the box (or click) to choose the part</Text>
            {e2.grid && mapWithFrame(e2) && Svg ? (
              <Box position="relative" width={Math.min(e2.grid.cols, half)} height={Math.max(4, Math.round((Math.min(e2.grid.cols, half) * e2.srcH) / Math.max(1, e2.srcW) / 2))}>
                <Box key={`map-${e2.frame.panX.toFixed(3)}-${e2.frame.panY.toFixed(3)}-${e2.frame.zoom}-${e2.frame.aspect}`} width="100%" height="100%">
                  <Svg source={mapWithFrame(e2) ?? ''} alt="The whole photo, with the part you will see" />
                </Box>
                <Box position="absolute" top={0} left={0} width="100%" height="100%">
                  <Client key="drag" module="./drag.ts" props={{ frame: frameBox(e2) }} width="100%" height="100%" />
                </Box>
              </Box>
            ) : null}
          </Box>
          <Box flexDirection="column" gap={1}>
            <Text dimColor>How it will look</Text>
            {e2.preview && Svg ? <Box key={`preview-${e2.rev}-${e2.gblur}-${e2.gop}`} width={Math.min(half, 64)}><Svg source={withGlass(e2.preview, e2.gblur, e2.gop)} alt="How it will look, with the chat glass" /></Box> : null}
            <Text dimColor>{e2.result ? `${e2.result.width} × ${e2.result.height} px, ${e2.result.colours} colors, ${e2.result.layers} layer${e2.result.layers > 1 ? 's' : ''} · ${e2.result.chars.toLocaleString('en-US')} characters · ${e2.ms ?? 0} ms` : (e2.note ?? '')}</Text>
          </Box>
        </Box>
        <Box flexDirection="row" gap={3} flexWrap="wrap">
          <Client key="s-zoom" module="./slider.ts" props={{ name: 'zoom', label: 'Zoom', min: 1, max: 4, value: e2.frame.zoom, unit: '%', scale: 100 }} width={sliderW} height={2} />
          <Client key="s-dim" module="./slider.ts" props={{ name: 'dim', label: 'Darken, so text stays readable', min: 0, max: 0.7, value: e2.frame.dim, unit: '%', scale: 100 }} width={sliderW} height={2} />
        </Box>
        <Box flexDirection="row" gap={3} flexWrap="wrap">
          <Client key="s-gblur" module="./slider.ts" props={{ name: 'gblur', label: 'Blur behind the chat', min: 0, max: 24, value: e2.gblur, unit: ' px' }} width={sliderW} height={2} />
          <Client key="s-gop" module="./slider.ts" props={{ name: 'gop', label: 'Shade behind the chat', min: 0, max: 0.9, value: e2.gop, unit: '%', scale: 100 }} width={sliderW} height={2} />
        </Box>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Select key="aspect" label="Aspect ratio" value={String(e2.frame.aspect)} options={opt([['1.6', '16:10 (MacBook)'], ['1.7778', '16:9'], ['1.5', '3:2'], ['2.3333', '21:9']])} onSelect={(v: string) => press(() => { e2.frame = { ...e2.frame, aspect: Number(v) } })()} />
          <Button key="center" onPress={press(() => { e2.frame = { ...e2.frame, panX: 0, panY: 0 } })}>Center</Button>
          <Button key="motion" onPress={press(() => { e2.moving = !e2.moving })}>{e2.moving ? 'Motion: on' : 'Motion: off'}</Button>
        </Box>
        {e2.moving ? (
          <Box flexDirection="column" gap={1}>
            <Text bold>Motion</Text>
            {e2.analysis?.length ? <Text dimColor>Claude's reading of the photo. Fix anything wrong or add what it missed, then press Update.</Text> : <Text dimColor>{e2.analysing ? 'Claude is looking at the photo…' : 'Press "Analyze the photo": Claude describes it here, then you choose the motion with the chat below.'}</Text>}
            {e2.analysis?.length ? (
              <Box width="100%" flexDirection="column">
                <Input key={`reading-${e2.rev}-${(e2.analysis ?? []).length}`} rows={Math.min(10, Math.max(4, (e2.analysis ?? []).length + 1))} value={readingOf(e2)} submitLabel="Update" onInput={(v: string) => { e2.analysisText = v }} onSubmit={(v: string) => {
                  e2.analysisText = v
                  ;(e2.chat ??= []).push({ who: 'claude', text: 'Got it. I will go by your reading.' })
                  e2.draft = undefined
                  void draftSuggestion($, e2)
                }} />
              </Box>
            ) : null}
            {e2.effects?.length ? <Text dimColor>{`Motion set: ${e2.effects.map(f => f.kind + (f.strength ? ` (${f.strength})` : '')).join(', ')} · saved with the wallpaper`}</Text> : null}
            {(e2.chat ?? []).slice(-8).map((l, k) => <Text key={`chat-${k}`} color={l.who === 'you' ? undefined : 'suggestion'}>{`${l.who === 'you' ? 'You' : 'Claude'}: ${l.text}`}</Text>)}
            {e2.thinking ? <Text dimColor>Claude is thinking…</Text> : null}
            {e2.proposal ? (
              <Box flexDirection="row" gap={2} flexWrap="wrap">
                <Text>{`Suggested: ${e2.proposal.map(f => f.kind + (f.strength ? ` (${f.strength})` : '')).join(', ') || 'no motion'}`}</Text>
                <Button key="use-proposal" variant="primary" onPress={async () => { e2.effects = e2.proposal; e2.proposal = undefined; await previewEdit($, e2) }}>Try it on the background</Button>
                <Button key="drop-proposal" onPress={() => { e2.proposal = undefined; $.ui.invalidate('ui.render') }}>No</Button>
              </Box>
            ) : null}
            {e2.analysis?.length ? (
              <Box width="100%" flexDirection="column">
                {e2.drafting ? <Text dimColor>Writing a suggestion from the analysis…</Text> : <Text dimColor>A suggestion from the analysis is filled in. Change it as you like, then Send.</Text>}
                <Input key={`chat-in-${(e2.chat ?? []).length}-${e2.drafting ? 'w' : 'r'}`} rows={4} placeholder="How should it move? e.g. more petals, hair a little stronger" value={e2.draft ?? ''} submitLabel="Send" onInput={(v: string) => { e2.draft = v }} onSubmit={async (v: string) => {
                  const text = v.trim()
                  if (text && !e2.thinking) { e2.draft = ''; await chatSend($, e2, text) }
                }} />
              </Box>
            ) : null}
            <Box flexDirection="row" gap={2} flexWrap="wrap">
              <Button key="analyse" onPress={async () => { await analyseEdit($, e2); $.ui.invalidate('ui.render') }}>{e2.analysis?.length ? 'Analyze again' : 'Analyze the photo'}</Button>
              {e2.effects?.length ? <Button key="show" onPress={async () => { await previewEdit($, e2) }}>Show on the background</Button> : null}
            </Box>
          </Box>
        ) : null}
        <Box flexDirection="row" gap={2} flexWrap="wrap">
          <Button key="save" variant="primary" onPress={async () => { if (home) await saveEdit($, home); $.ui.invalidate('ui.render') }}>{e2.entryId ? 'Save changes and use' : 'Save and use'}</Button>
          {e2.entryId ? <Button key="save-new" onPress={async () => { if (home) await saveEdit($, home, true); $.ui.invalidate('ui.render') }}>Save as a new wallpaper</Button> : null}
          <Button key="cancel" onPress={async () => { edit = undefined; await endPreview($); if (picture) await $.theme.set(lookOf(picture)); $.ui.invalidate('ui.render') }}>Cancel</Button>
        </Box>
      </Box>
    ) : null
    // the editor replaces the list while a wallpaper is open; Back, Cancel and saving return to the list
    if (editor) {
      return (
        <Box flexDirection="column" gap={1}>
          {problem ? <Text color="warning">{problem}</Text> : null}
          {editor}
        </Box>
      )
    }
    return (
      <Box flexDirection="column" gap={1}>
        {problem ? <Text color="warning">{problem}</Text> : null}
        {entries.length === 0 ? <Text>No saved wallpapers yet.</Text> : <Box flexDirection="row" flexWrap="wrap" gap={2}>{cards}</Box>}
        <Box flexDirection="row" gap={2} flexWrap="wrap">
          <Button key="new" onPress={async () => {
            let line: string
            try { line = await choosePhoto($) } catch (err) { line = `Failed: ${err instanceof Error ? err.message : String(err)}` }
            await $.store.set('chooseNote', { at: Date.now(), line, ms: edit?.ms })
            $.ui.invalidate('ui.render')
          }}>+ New wallpaper</Button>
          <Button key="close" role="dismiss" onPress={() => $.ui.close({ id: 'wallpapers' })}>Close</Button>
        </Box>
      </Box>
    )
  }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: TOOL,
      description:
        'Adds motion to the wallpaper now showing (a one-layer picture from the Wallpapers library) and saves it with that wallpaper. ' +
        'Use it when the person asks you in the chat; the usual way is the motion chat in the Wallpapers panel. ' +
        'Regions are fractions of the picture (0-1) from its top-left corner. ' +
        'Kinds: shimmer (light glinting on water), twinkle (stars or small lights), drift (mist or clouds sliding), flicker (a glow that wavers, for lamps or fire), petals (petals or leaves blown across, right to left), gust (wind sweeping over grass or a field, right to left), sway (moves real parts of the picture a little in the wind: flowers, grass, hair, a hem; pick tone light/dark to take only the light or dark colours in the region, and pivot top/bottom for where each part is held). ' +
        'Calling it again replaces the earlier effects. Pass an empty list to show the still picture.',
      inputSchema: {
        type: 'object',
        properties: {
          effects: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['shimmer', 'twinkle', 'drift', 'flicker', 'petals', 'gust', 'sway'] },
                region: {
                  type: 'object',
                  properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
                  required: ['x', 'y', 'w', 'h'],
                },
                strength: { type: 'string', enum: ['subtle', 'normal', 'strong'] },
                color: { type: 'string', description: 'Optional CSS colour of the light, e.g. #ffe7c2' },
                tone: { type: 'string', enum: ['light', 'dark', 'any'], description: 'sway only: which colours in the region move' },
                pivot: { type: 'string', enum: ['top', 'bottom'], description: 'sway only: where each part is held (bottom for flowers, top for hair or a hem)' },
              },
              required: ['kind', 'region'],
            },
          },
        },
        required: ['effects'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'wallpaper_analysis',
      description:
        "Hands Claude's reading of the current wallpaper's picture to the Wallpapers panel, where the person checks it and " +
        'chooses motion in a small chat. Parts: what each is and where (a short English sentence), its region as fractions ' +
        'of the picture (x, y, w, h from the top-left), its tone (light, dark or any) and motion kinds that would suit it.',
      inputSchema: {
        type: 'object',
        properties: {
          parts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                region: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } }, required: ['x', 'y', 'w', 'h'] },
                tone: { type: 'string', enum: ['light', 'dark', 'any'] },
                ideas: { type: 'array', items: { type: 'string' } },
              },
              required: ['text', 'region'],
            },
          },
        },
        required: ['parts'],
      },
      isDeferred: false,
    })
    await $.command.register({ name: 'wallpaper', description: 'Open your wallpapers: pick one, make a new one, edit or delete' })
    await $.command.register({ name: 'wallpaper-off', description: 'Take the wallpaper off' })
    await $.process.run(['mkdir', '-p', workDir($.plugin.root)])
    const stored = await $.store.get('svg')
    picture = typeof stored === 'string' ? stored : undefined
    // a reload starts the module over, so the background is claimed and drawn again
    if (picture) {
      await $.theme.set(lookOf(picture))
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  // Claude's reading of the photo, for the editor's motion chat
  on('tool.run', { tool: 'mcp__desktop-wallpaper__wallpaper_analysis' }, async ($, e) => {
    const parts = ((e as unknown as { parts?: Part[] }).parts ?? []).slice(0, 10)
    if (!edit) return { result: 'The editor is closed; open the wallpaper with + New wallpaper or Edit and press Analyze the photo.' }
    edit.analysis = parts
    edit.analysing = false
    edit.chat = []
    edit.proposal = undefined
    edit.draft = undefined
    edit.analysisText = undefined
    void draftSuggestion($, edit)
    await $.ui.open({ id: 'wallpapers', title: 'Wallpapers' })
    $.ui.invalidate('ui.render')
    return { result: `The analysis (${parts.length} parts) is in the Wallpapers panel's editor.` }
  })

  // motion Claude sets directly on the wallpaper now showing, when asked in the conversation
  on('tool.run', { tool: `mcp__desktop-wallpaper__${TOOL}` }, async ($, e) => {
    const effects = ((e as unknown as { effects?: Effect[] }).effects ?? []).slice(0, 6)
    const home = /^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/.exec($.plugin.root)?.[1] ?? ''
    const current = await $.store.get('current')
    const entry = typeof current === 'string' ? (await listEntries($, home)).find(x => x.id === current) : undefined
    if (!entry) return { result: 'No wallpaper from the library is showing. Pick one with /wallpaper first.' }
    const base = (await $.fs.read(`${libDir(home)}/${entry.id}.svg`)).trim()
    if (layersOf(base).length > 1) return { result: `${entry.name} is a two-layer still; open it with Edit, turn Motion on and save it as one layer first.` }
    const problem = problemWith(withMotion(base, effects))
    if (problem) return { result: problem }
    await saveEntry($, home, { ...entry, effects })
    return { result: await useEntry($, home, entry.id) }
  })

  on('ui.message', async ($, e) => {
    if (e.requestId !== 'wallpapers' || !edit) return {}
    const ed = edit
    const d = e.data as { kind?: string; name?: string; value?: number; final?: boolean; dfx?: number; dfy?: number; fx?: number; fy?: number }
    const clampPan = () => {
      const c = cropOf({ width: ed.srcW, height: ed.srcH, rgba: new Uint8Array(0) }, ed.frame)
      ed.frame = { ...ed.frame, panX: c.panX, panY: c.panY }
    }
    if (d.kind === 'slider' && typeof d.value === 'number') {
      if (d.name === 'zoom') ed.frame = { ...ed.frame, zoom: d.value }
      if (d.name === 'dim') ed.frame = { ...ed.frame, dim: d.value }
      if (d.name === 'gblur') ed.gblur = Math.round(d.value)
      if (d.name === 'gop') ed.gop = Math.round(d.value * 100) / 100
      clampPan()
      if (d.final && (d.name === 'zoom' || d.name === 'dim')) await reconvert($, ed)
    } else if (d.kind === 'drag' || d.kind === 'point') {
      const c = cropOf({ width: ed.srcW, height: ed.srcH, rgba: new Uint8Array(0) }, ed.frame)
      if (d.kind === 'point' && typeof d.fx === 'number' && typeof d.fy === 'number') {
        const sx = d.fx * ed.srcW - c.sw / 2, sy = d.fy * ed.srcH - c.sh / 2
        ed.frame = { ...ed.frame, panX: ((ed.srcW - c.sw) / 2 - sx) / c.sw, panY: ((ed.srcH - c.sh) / 2 - sy) / c.sh }
      } else {
        ed.frame = { ...ed.frame, panX: ed.frame.panX - ((d.dfx ?? 0) * ed.srcW) / c.sw, panY: ed.frame.panY - ((d.dfy ?? 0) * ed.srcH) / c.sh }
      }
      clampPan()
      if (d.final) await reconvert($, ed)
    }
    $.ui.invalidate('ui.render')
    return {}
  })

  on('command.run', { command: 'wallpaper' }, async $ => {
    const opened = await $.ui.open({ id: 'wallpapers', title: 'Wallpapers' })
    return { text: opened.isPlaced ? 'Opened your wallpapers.' : `The panel didn't open: ${opened.reason ?? ''}` }
  })

  on('ui.render', { component: 'Pane', requestId: 'wallpapers' }, async ($, e) => {
    try {
      return await drawPane($, e)
    } catch (err) {
      const { Text } = $.ui.resolve(e)
      return <Text>{`The panel failed: ${err instanceof Error ? err.message : String(err)}`}</Text>
    }
  })

  on('command.run', { command: 'wallpaper-off' }, async $ => {
    picture = undefined
    await $.store.delete('svg')
    await $.store.delete('current')
    const cleared = await $.theme.clear()
    $.ui.invalidate('ui.render')
    return { text: cleared.isDrawn ? 'Background turned off. Your wallpapers are kept; pick one with /wallpaper.' : cleared.reason }
  })

  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if (e.props.plugin !== $.plugin.name || e.props.scene !== SCENE) return next(e)
    if (e.surface !== 'desktop' && e.surface !== 'mobile') return next(e)
    if (!picture) return next(e)
    const { Box, Svg } = $.ui.resolve(e)
    const layers = layersOf(picture)
    // one layer is drawn as one bare Svg, the only way the app animates a background; a two-layer still
    // stacks its layers in a Box
    if (layers.length === 1) return <Svg source={picture} alt="Your wallpaper" isInteractive />
    return (
      <Box width="100%" height="100%" overflow="hidden">
        {layers.map((source, k) => <Svg source={source} alt={k === 0 ? 'Your wallpaper' : 'More of the same picture'} />)}
      </Box>
    )
  })
}
