import type { Register, ThemeSetArgs } from 'claude-code'
import { convertPhoto, cropOf, overviewOf, type Converted, type Frame } from './convert'
import { canMakeWallpapers, copyFile, cropToPng, ensureFolder, homeDir, hostInit, pickPhoto, preparePhoto, trash } from './host'
import { CYCLE_MS, GUST_MS, nextGust, restOf, sizeOf, withMotion, type Effect, type Region } from './motion'
import { layersOf, MAX_CHARS, problemWith, thumbnail, thumbs, withGlass } from './pictures'
import { artOf, dress, fromTemplate, labelOf, readDesign, roomFor, STYLES, stickerGroup, TEMPLATE_RULES, type Design, type Sticker } from './stickers'

// Your own photo behind the conversation in the Claude desktop app, still or moving.
//
// `/wallpaper` opens the Wallpapers panel. Its home screen is the library of saved wallpapers; "+ New
// wallpaper" and Edit open the editor in the same panel. The editor picks a photo with the system's file
// dialog, decodes it with the system's tools (host.ts: sips on macOS, PowerShell on Windows) and redraws it
// as runs of colour in WebAssembly (convert.ts, bin/convert.wasm). With Motion on, Claude reads the photo once (the `wallpaper_analysis` tool) and
// a small chat in the panel turns that reading into motion, which can be tried on the background before
// it is saved.
//
// The app draws a background from SVG alone and animates it only as one bare Svg, so a moving wallpaper is
// one layer (see pictures.ts for the limits and motion.ts for why motion comes in gusts).

const SCENE = 'wallpaper'
// how many times taller than wide a cell of the desktop's panel is (its code font's line height over its
// advance); found from where a placed sticker landed against the pointer: 2 put it above the pointer and
// 2.5 below it
const CELL_TALL = 2.25
const TOOL = 'wallpaper_motion'

let picture: string | undefined
let gusts: { cancel: () => void } | undefined
// the full moving picture whose gusts are being played; `picture` holds it during a gust and its still rest
// (restOf) in between
let movingFull: string | undefined
// the share of the context window used, as the live context sticker shows it
let liveUsed = 0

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
function workDir(): string {
  return `${homeDir()}/.claude/wallpapers/.work`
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
  /** Stickers on the wallpaper, the one being placed, and a count bumped when they change. */
  stickers?: Sticker[]
  picked?: string
  stickerRev?: number
  /** Characters the last conversion left for stickers. */
  stickerRoom?: number
  /** The chat that designs a sticker with Claude, the design it wrote last, and the text in its box. */
  designChat?: Line[]
  designDraft?: { w: number; h: number; template: string }
  designThinking?: boolean
  designInput?: string
}
let edit: Edit | undefined

// ---- context stickers (stickers.ts) ----

// the stickers the person designed with Claude, kept in ~/.claude/wallpapers/stickers as <id>.json
const designs = new Map<string, Design>()
const designDir = (home: string): string => `${libDir(home)}/stickers`

async function loadDesigns($: Api, home: string): Promise<void> {
  designs.clear()
  let names: string[] = []
  try { names = (await $.fs.list(designDir(home))).map((f: { name: string }) => f.name).filter((n: string) => n.endsWith('.json')) } catch { return }
  for (const n of names.sort()) {
    try {
      const d = JSON.parse(await $.fs.read(`${designDir(home)}/${n}`)) as Design
      if (d.id && d.template) designs.set(d.id, d)
    } catch {
      // a broken design is left out
    }
  }
}

// a picture with its stickers on it, showing the context as it is now, as the app will draw it
function dressed(svg: string, stickers?: readonly Sticker[]): string {
  if (!stickers?.some(s => s.on)) return svg
  const { W, H } = sizeOf(svg)
  return dress(svg, stickerGroup(stickers, liveUsed, W, H, designs))
}

const DESIGN_SYSTEM = [
  'You design small stickers for a wallpaper in the Claude desktop app. Each sticker is a live gauge of how much of the',
  'conversation\'s context window is used. You talk with the person about the look they want and write the design.',
  TEMPLATE_RULES,
  'Reply briefly in the language the person writes in: one or two sentences on what you made or changed. End every reply',
  'with the complete design in a fenced block: ```svg <svg viewBox="0 0 W H">...</svg>```.',
].join(' ')

// one turn of the design chat; the reply's ```svg block becomes the draft shown in the editor
async function designSend($: Api, e: Edit, text: string): Promise<void> {
  const log = (e.designChat ??= [])
  log.push({ who: 'you', text })
  e.designThinking = true
  $.ui.invalidate('ui.render')
  const now = e.designDraft ? `The design so far:\n<svg viewBox="0 0 ${e.designDraft.w} ${e.designDraft.h}">${e.designDraft.template}</svg>` : 'No design yet.'
  const talk = log.slice(-10).map(l => `${l.who === 'you' ? 'Person' : 'You'}: ${l.text}`).join('\n')
  let reply: string
  try {
    const r = (await $.model.complete({ model: 'sonnet', system: DESIGN_SYSTEM, prompt: `${now}\n\nConversation:\n${talk}\n\nYou:`, maxTokens: 4000, timeoutMs: 120000 })) as unknown as { isAnswered?: boolean; text?: string; reason?: string }
    reply = r.isAnswered && r.text ? r.text : `(No answer: ${r.reason ?? 'unknown'})`
  } catch (err) {
    reply = `(No answer: ${err instanceof Error ? err.message : String(err)})`
  }
  const block = /```(?:svg|xml)?\s*(<svg[\s\S]*?<\/svg>)\s*```/i.exec(reply)
  if (block) {
    const read = readDesign(block[1] ?? '')
    if ('error' in read) reply = `${reply.replace(block[0], '').trim()}\n(That design can't be used: ${read.error} Ask again.)`
    else { e.designDraft = read; reply = reply.replace(block[0], '').trim() }
  }
  log.push({ who: 'claude', text: reply || 'Here it is.' })
  e.designThinking = false
  $.ui.invalidate('ui.render')
}

// keeps the draft as one of the person's designs and puts it on the wallpaper
async function keepDesign($: Api, e: Edit): Promise<void> {
  const d = e.designDraft
  if (!d) return
  const home = homeDir()
  const id = `${Date.now()}`
  const design: Design = { id, name: `My sticker ${designs.size + 1}`, ...d }
  await ensureFolder($, designDir(home))
  await $.fs.write(`${designDir(home)}/${id}.json`, JSON.stringify(design))
  designs.set(id, design)
  addSticker(e, `custom:${id}`)
}

// a draft at three levels side by side, for the editor
function draftPreview(d: { w: number; h: number; template: string }): string {
  const gap = 12
  const parts = [20, 60, 90].map((u, i) => `<g transform="translate(${i * (d.w + gap)} 0)">${fromTemplate(d, u).body}</g>`).join('')
  const W = d.w * 3 + gap * 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 ${W + 16} ${d.h + 16}"><rect x="-8" y="-8" width="${W + 16}" height="${d.h + 16}" rx="10" fill="#4a5068"/>${parts}</svg>`
}

// reads how much of the context is used; when it changed and the wallpaper showing has a sticker on,
// draws the wallpaper again with the new figure
async function refreshContext($: Api): Promise<void> {
  const pct = (await $.session.usage()).context?.percent
  if (typeof pct !== 'number') return
  const used = Math.max(0, Math.min(100, Math.round(pct)))
  if (used === liveUsed) return
  liveUsed = used
  if (edit?.stickers?.some(st => st.on)) { edit.stickerRev = (edit.stickerRev ?? 0) + 1; $.ui.invalidate('ui.render') }
  await redrawStickers($)
}

// draws the wallpaper showing again with its stickers as they are now (the context now, the sticker
// designs of this version), when it has any on
async function redrawStickers($: Api): Promise<void> {
  const live = (list?: readonly Sticker[]) => !!list?.some(st => st.on)
  // a picture being tried on the background stays until the editor is done
  if (beforePreview !== undefined) return
  const home = homeDir()
  const current = await $.store.get('current')
  const entry = typeof current === 'string' ? (await listEntries($, home)).find(x => x.id === current) : undefined
  if (!entry || !live(entry.stickers)) return
  const base = (await $.fs.read(`${libDir(home)}/${entry.id}.svg`)).trim()
  const full = dressed(motionOf(entry).length > 0 ? withMotion(base, motionOf(entry)) : base, entry.stickers)
  if (problemWith(full)) return
  await $.store.set('svg', full)
  thumbs.delete(entry.id)
  if (full.includes('data-motion="1"')) {
    // the next gust starts from the new picture, and what shows now takes it at once
    movingFull = full
    picture = picture?.startsWith('<svg data-rest="1"') ? restOf(full) : full
  } else picture = full
  $.ui.invalidate('ui.render')
}

// the characters the stickers that are on take at full size (at 100%, the longest figure)
function stickerChars(e: Edit): number {
  if (!e.stickers?.some(s => s.on)) return 0
  const W = e.result?.width ?? 1600, H = e.result?.height ?? 1000
  return stickerGroup(e.stickers, 100, W, H, designs).length
}

// converts the photo again when the stickers now on need a different share of the room
async function refit($: Api, e: Edit): Promise<void> {
  const chars = stickerChars(e)
  const before = roomFor(e.stickerRoom ?? 0, e.moving), after = roomFor(chars, e.moving)
  if (JSON.stringify(before) !== JSON.stringify(after) || (after && chars > (e.stickerRoom ?? 0))) await reconvert($, e)
}

function addSticker(e: Edit, art: string): void {
  const list = (e.stickers ??= [])
  // left of the chat, which covers the middle of the window, one under another: the right side is often
  // under this panel and the bottom under the message box
  const n = list.length
  const s: Sticker = { id: `${Date.now()}`, art, x: 0.12 + 0.1 * Math.floor(n / 4), y: 0.2 + 0.17 * (n % 4), size: 0.14, tilt: 0, on: true }
  list.push(s)
  e.picked = s.id
  e.stickerRev = (e.stickerRev ?? 0) + 1
}

async function reconvert($: Api, e: Edit): Promise<void> {
  const w = workDir()
  const f = e.frame
  const chars = stickerChars(e)
  e.stickerRoom = chars
  const { result, info } = await convertPhoto($, `${w}/edit.bmp`, f, e.moving, roomFor(chars, e.moving))
  e.frame = { ...f, panX: info.panX, panY: info.panY }
  if (info.srcW) { e.srcW = info.srcW; e.srcH = info.srcH }
  e.ms = info.ms
  if (result) {
    const svg = result.svg
    e.result = result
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
  const w = workDir()
  const bmp = `${w}/edit.bmp`
  // the JPEG is kept with the wallpaper so Edit can reopen it later
  const failed = await preparePhoto($, path, bmp, `${w}/edit-photo.jpg`)
  if (failed !== undefined) return `Couldn't read that photo: ${failed}`
  const overviewSvg = await overviewOf($, bmp)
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
  const unsupported = await canMakeWallpapers($)
  if (unsupported) return unsupported
  const path = given ?? (await pickPhoto($))
  if (!path) return 'No photo chosen.'
  return loadPhoto($, path)
}

// reopens a saved wallpaper in the editor with the photo and settings it was made with
async function editEntry($: Api, home: string, id: string): Promise<string> {
  const entry = (await listEntries($, home)).find(x => x.id === id)
  if (!entry) return 'That wallpaper is gone.'
  if (!entry.photo) return `${entry.name} was made before photos were kept, so it can't be edited. Make it again with + New wallpaper.`
  const s0 = entry.settings
  return loadPhoto($, `${libDir(home)}/${entry.photo}`, {
    entryId: entry.id, name: entry.name, analysis: entry.analysis, analysisText: entry.analysisText, effects: entry.effects, stickers: entry.stickers?.filter(st => artOf(st.art, 0, designs)),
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
  const entry: Entry = { id, name: e.name?.trim() || old?.name || `Wallpaper ${entries.length + 1}`, effects, photo: `${id}.photo.jpg`, settings, analysis: e.analysis ?? old?.analysis, analysisText: e.analysisText ?? old?.analysisText, stickers: e.stickers?.length ? e.stickers : undefined, motionOff: effects.length > 0 ? old?.motionOff : undefined }
  await copyFile($, `${workDir()}/edit-photo.jpg`, `${libDir(home)}/${id}.photo.jpg`)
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
async function previewEdit($: Api, e: Edit, quiet = false): Promise<void> {
  if (!e.result) return
  const still = e.result.svg.replace(/^<svg /, `<svg data-glass="${e.gblur} ${e.gop}" `)
  const svg = dressed(e.moving && e.effects?.length ? withMotion(still, e.effects) : still, e.stickers)
  const log = (e.chat ??= [])
  if (problemWith(svg)) {
    log.push({ who: 'claude', text: `That does not fit (${svg.length.toLocaleString('en-US')} of ${MAX_CHARS.toLocaleString('en-US')} characters). Ask for fewer effects or smaller areas, or turn a sticker off.` })
  } else {
    if (beforePreview === undefined) beforePreview = picture ?? ''
    picture = svg
    await $.theme.set(lookOf(svg))
    if (!quiet) log.push({ who: 'claude', text: `It is on your background now (not saved yet; chat glass: blur ${e.gblur} px, shade ${Math.round(e.gop * 100)}%). Tell me what to change, or press Save.` })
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
  const bmp = `${workDir()}/edit.bmp`
  const png = `${workDir()}/frame.png`
  await cropToPng($, bmp, png, c)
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
  /** Stickers placed on it, drawn over the picture when it is used. */
  stickers?: Sticker[]
  /** Motion switched off from the list: the effects stay saved, the picture shows still. */
  motionOff?: boolean
}

// the motion a wallpaper plays now: its effects, unless motion is switched off for it in the list
const motionOf = (entry: Entry): Effect[] => (entry.motionOff ? [] : entry.effects)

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
  await ensureFolder($, libDir(home))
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

// moves a wallpaper's files to the Trash or Recycle Bin rather than deleting them, so a slip can be undone
let confirmDelete: string | undefined
async function deleteEntry($: Api, home: string, id: string): Promise<void> {
  const files = []
  for (const ext of ['svg', 'json', 'photo.jpg']) {
    const path = `${libDir(home)}/${id}.${ext}`
    if (await $.fs.exists(path)) files.push({ path, name: `wallpaper-${id}.${ext}` })
  }
  await trash($, files)
  thumbs.delete(id)
  if ((await $.store.get('current')) === id) await $.store.delete('current')
  if (edit?.entryId === id) edit = undefined
}

// puts a saved wallpaper (its picture with its motion) on the background
async function useEntry($: Api, home: string, id: string): Promise<string> {
  const entry = (await listEntries($, home)).find(e => e.id === id)
  if (!entry) return 'That wallpaper is gone.'
  const base = (await $.fs.read(`${libDir(home)}/${id}.svg`)).trim()
  const svg = dressed(motionOf(entry).length > 0 ? withMotion(base, motionOf(entry)) : base, entry.stickers)
  const problem = problemWith(svg)
  if (problem) return problem
  await $.fs.write(`${workDir()}/base.svg`, base)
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
    const home = homeDir()
    const entries = home ? await listEntries($, home) : []
    const current = await $.store.get('current')
    const cards = []
    for (const entry of entries) {
      let thumb = thumbs.get(entry.id)
      if (!thumb && home) {
        thumb = dressed(thumbnail(await $.fs.read(`${libDir(home)}/${entry.id}.svg`)), entry.stickers)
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
          }}>{`${isCurrent ? '● ' : ''}${entry.name}${motionOf(entry).length > 0 ? ' · moving' : ''}`}</Button>
          <Box flexDirection="row" gap={1} flexWrap="wrap">
          {entry.effects.length > 0 ? (
            <Button key={`motion-${entry.id}`} variant={entry.motionOff ? undefined : 'primary'} onPress={async () => {
              if (!home) return
              await saveEntry($, home, { ...entry, motionOff: entry.motionOff ? undefined : true })
              // the wallpaper showing changes at once; another one just keeps the setting for when it is used
              if (isCurrent && beforePreview === undefined) await useEntry($, home, entry.id)
              $.ui.invalidate('ui.render')
            }}>{entry.motionOff ? 'Motion off' : 'Motion on'}</Button>
          ) : null}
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
    // the preview with its stickers, sized in cells to the picture's shape (see CELL_TALL)
    const picked = e2?.stickers?.find(s => s.id === e2.picked)
    const pw = Math.min(half, 64)
    const ph = e2?.result ? Math.max(4, Math.round((pw * e2.result.height) / Math.max(1, e2.result.width) / CELL_TALL)) : 8
    const previewSvg = e2?.preview ? withGlass(dressed(e2.preview, e2.stickers), e2.gblur, e2.gop) : undefined
    // every change to the stickers shows on the real background at once (not saved until Save)
    const stickerPress = (f: () => void | Promise<void>, refitAfter = false) => async () => {
      if (edit) { await f(); if (refitAfter) await refit($, edit); await previewEdit($, edit, true) }
      $.ui.invalidate('ui.render')
    }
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
            <Text dimColor>{picked ? 'How it will look · click or drag here to place the sticker' : 'How it will look'}</Text>
            {previewSvg && Svg ? (
              // the placing area needs a height in cells (a box sized only by its picture gives it none),
              // so the box is made as tall as the picture draws: its width in cells times the picture's
              // shape times how much taller than wide a cell is
              <Box position="relative" width={pw} height={ph}>
                <Box key={`preview-${e2.rev}-${e2.gblur}-${e2.gop}-${e2.stickerRev ?? 0}`} width="100%" height="100%"><Svg source={previewSvg} alt="How it will look, with the chat glass" /></Box>
                {picked ? (
                  <Box position="absolute" top={0} left={0} width="100%" height="100%">
                    <Client key="place" module="./place.ts" props={{}} width="100%" height="100%" />
                  </Box>
                ) : null}
              </Box>
            ) : null}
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
        <Box flexDirection="column" gap={1}>
          <Text bold>Context stickers</Text>
          <Text dimColor>Each one shows how much of the context is used and updates as you chat. Add one, then click or drag on the preview to place it. This panel and the message box cover part of the background.</Text>
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            {Object.entries(STYLES).map(([name, st]) => (
              <Button key={`add-${name}`} onPress={stickerPress(() => addSticker(e2, `context:${name}`), true)}>{st.label}</Button>
            ))}
            {[...designs.values()].map(d => (
              <Button key={`add-design-${d.id}`} onPress={stickerPress(() => addSticker(e2, `custom:${d.id}`), true)}>{d.name}</Button>
            ))}
          </Box>
          {(e2.stickers ?? []).map(st => (
            <Box key={`st-${st.id}`} flexDirection="row" gap={1} flexWrap="wrap">
              <Button key={`pick-${st.id}`} variant={st.id === e2.picked ? 'primary' : undefined} onPress={stickerPress(() => { e2.picked = st.id === e2.picked ? undefined : st.id })}>{`${st.id === e2.picked ? '● ' : ''}${labelOf(st.art, designs)} · ${Math.round(st.size * 100)}%`}</Button>
              <Button key={`smaller-${st.id}`} onPress={stickerPress(() => { st.size = Math.max(0.03, Math.round(st.size * 0.8 * 1000) / 1000); e2.picked = st.id; e2.stickerRev = (e2.stickerRev ?? 0) + 1 })}>－</Button>
              <Button key={`bigger-${st.id}`} onPress={stickerPress(() => { st.size = Math.min(0.6, Math.round(st.size * 1.25 * 1000) / 1000); e2.picked = st.id; e2.stickerRev = (e2.stickerRev ?? 0) + 1 })}>＋</Button>
              <Text dimColor>{st.on ? 'shown' : 'hidden'}</Text>
              <Button key={`on-${st.id}`} onPress={stickerPress(() => { st.on = !st.on; e2.stickerRev = (e2.stickerRev ?? 0) + 1 }, true)}>{st.on ? 'Hide' : 'Show'}</Button>
              <Button key={`rm-${st.id}`} onPress={stickerPress(() => {
                e2.stickers = (e2.stickers ?? []).filter(x => x.id !== st.id)
                if (e2.picked === st.id) e2.picked = undefined
                e2.stickerRev = (e2.stickerRev ?? 0) + 1
              }, true)}>🗑</Button>
            </Box>
          ))}
          {picked ? (
            <Box flexDirection="row" gap={3} flexWrap="wrap">
              <Client key={`s-ssize-${picked.id}`} module="./slider.ts" props={{ name: 'ssize', label: 'Sticker size', min: 0.03, max: 0.6, value: picked.size, unit: '%', scale: 100 }} width={sliderW} height={2} />
              <Client key={`s-stilt-${picked.id}`} module="./slider.ts" props={{ name: 'stilt', label: 'Tilt', min: -45, max: 45, value: picked.tilt, unit: '°' }} width={sliderW} height={2} />
            </Box>
          ) : null}
          <Text bold>Design your own with Claude</Text>
          <Text dimColor>Describe the look; Claude draws a gauge that fills with the context used. Change it by chatting, then add it.</Text>
          {(e2.designChat ?? []).slice(-6).map((l, k) => <Text key={`dchat-${k}`} color={l.who === 'you' ? undefined : 'suggestion'}>{`${l.who === 'you' ? 'You' : 'Claude'}: ${l.text}`}</Text>)}
          {e2.designThinking ? <Text dimColor>Claude is designing…</Text> : null}
          {e2.designDraft && Svg ? (
            <Box flexDirection="column" gap={1}>
              <Box key={`draft-${(e2.designChat ?? []).length}`} width={Math.min(half, 48)}><Svg source={draftPreview(e2.designDraft)} alt="The design at 20%, 60% and 90% used" /></Box>
              <Box flexDirection="row" gap={2} flexWrap="wrap">
                <Button key="keep-design" variant="primary" onPress={stickerPress(() => keepDesign($, e2), true)}>Add this sticker</Button>
                <Button key="drop-design" onPress={() => { e2.designDraft = undefined; e2.designChat = []; $.ui.invalidate('ui.render') }}>Start over</Button>
              </Box>
            </Box>
          ) : null}
          <Box width="100%" flexDirection="column">
            <Input key={`design-in-${(e2.designChat ?? []).length}`} rows={3} placeholder="e.g. a thin glass bar with the number on the right, soft neon" value={e2.designInput ?? ''} submitLabel="Send" onInput={(v: string) => { e2.designInput = v }} onSubmit={async (v: string) => {
              const text = v.trim()
              if (text && !e2.designThinking) { e2.designInput = ''; await designSend($, e2, text) }
            }} />
          </Box>
          {e2.stickers?.some(st => st.on) ? <Button key="show-stickers" onPress={async () => { await previewEdit($, e2) }}>Show on the background</Button> : null}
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
    await hostInit($)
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
    await ensureFolder($, workDir())
    await loadDesigns($, homeDir()).catch(() => undefined)
    const stored = await $.store.get('svg')
    picture = typeof stored === 'string' ? stored : undefined
    const pct = (await $.session.usage().catch(() => undefined))?.context?.percent
    if (typeof pct === 'number') liveUsed = Math.max(0, Math.min(100, Math.round(pct)))
    // a moving picture plays one gust every CYCLE_MS and shows its still rest in between (motion.ts says why);
    // drawing it again, marked with the next gust's number, starts the next gust
    gusts?.cancel()
    let gust = 0
    movingFull = undefined
    gusts = $.clock.every(CYCLE_MS, () => {
      if (picture?.includes('data-motion="1"')) movingFull = picture
      else if (!picture?.startsWith('<svg data-rest="1"')) movingFull = undefined
      if (!movingFull) return
      const shown = nextGust(movingFull, ++gust)
      movingFull = shown
      picture = shown
      $.ui.invalidate('ui.render')
      $.clock.after(GUST_MS, () => {
        if (picture !== shown) return
        picture = restOf(shown)
        $.ui.invalidate('ui.render')
      })
    })
    // the stored picture may carry stickers drawn by an older version or an older figure: draw them again
    await redrawStickers($).catch(() => undefined)
    // a reload starts the module over, so the background is claimed and drawn again
    if (picture) {
      await $.theme.set(lookOf(picture))
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  // the live context sticker follows the context: read again after each prompt, turn and compaction
  on('prompt.submit', async ($, e, next) => {
    const sent = await next(e)
    await refreshContext($).catch(() => undefined)
    return sent
  })
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    await refreshContext($).catch(() => undefined)
    return done
  })
  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    await refreshContext($).catch(() => undefined)
    return done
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
    const home = homeDir()
    const current = await $.store.get('current')
    const entry = typeof current === 'string' ? (await listEntries($, home)).find(x => x.id === current) : undefined
    if (!entry) return { result: 'No wallpaper from the library is showing. Pick one with /wallpaper first.' }
    const base = (await $.fs.read(`${libDir(home)}/${entry.id}.svg`)).trim()
    if (layersOf(base).length > 1) return { result: `${entry.name} is a two-layer still; open it with Edit, turn Motion on and save it as one layer first.` }
    const problem = problemWith(dressed(withMotion(base, effects), entry.stickers))
    if (problem) return { result: problem }
    // motion asked for in the conversation plays, even where it was switched off in the list
    await saveEntry($, home, { ...entry, effects, motionOff: undefined })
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
    const st = ed.stickers?.find(x => x.id === ed.picked)
    if (d.kind === 'place' && st && typeof d.fx === 'number' && typeof d.fy === 'number') {
      st.x = Math.round(d.fx * 1000) / 1000
      st.y = Math.round(d.fy * 1000) / 1000
      ed.stickerRev = (ed.stickerRev ?? 0) + 1
      if (d.final) await previewEdit($, ed, true)
    } else if (d.kind === 'slider' && typeof d.value === 'number' && (d.name === 'ssize' || d.name === 'stilt')) {
      if (st && d.name === 'ssize') st.size = Math.round(d.value * 1000) / 1000
      if (st && d.name === 'stilt') st.tilt = Math.round(d.value)
      ed.stickerRev = (ed.stickerRev ?? 0) + 1
      if (d.final) await previewEdit($, ed, true)
    } else if (d.kind === 'slider' && typeof d.value === 'number') {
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
