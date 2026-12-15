import type { Register, ThemeSetArgs } from 'claude-code'
import { convertPhoto, cropOf, overviewOf, type Converted, type Frame } from './convert'
import { canCutOut, canMakeWallpapers, convertOutside, copyFile, cropToPng, cutOut, ensureFolder, homeDir, hostInit, keepReference, pickPhoto, pngFromBmp, preparePhoto, resizeCutOut, runIsolated, screenSize, trash, windowSize } from './host'
import { bmpOfPhoto, charsOf, fromBase64, photoFromPixels, pixelsOf, readBmp, toBase64, type PhotoPaths } from './photo-sticker'
import { currentOf, DESIGN_AGENT, designContext, DESIGN_SYSTEM, unknownPhoto } from './design-chat'
import { FRAME_AT, readPictures, scriptOf, type Reference } from './drawing'
import { customProblem, cycleMsOf, DEFAULT_QUALITY, GUST_MS, nextGust, restOf, sizeOf, withMotion, type Effect, type Region } from './motion'
import { layersOf, MAX_CHARS, partOf, problemWith, listPart, sectionPart, thumbnail, thumbs, withGlass, type Shown } from './pictures'
import { artOf, dress, figure, fromTemplate, labelOf, readDesign, roomFor, SHOWS, STYLES, stickerGroup, type Art, type Design, type Drawn, type Frames, type Sticker } from './stickers'

// Your own photo behind the conversation in the Claude desktop app, still or moving.
//
// `/wallpaper` opens the Wallpapers panel. Its home screen is the library of saved wallpapers; "+ New
// wallpaper" and Edit open the editor in the same panel. The editor picks a photo with the system's file
// dialog, decodes it with the system's tools (host.ts: sips on macOS, PowerShell on Windows) and redraws it
// as runs of colour in WebAssembly (convert.ts, helpers/convert.wasm). With Motion on, Claude reads the photo once (the `wallpaper_analysis` tool) and
// a small chat in the panel turns that reading into motion, which can be tried on the background before
// it is saved.
//
// The app draws a background from SVG alone and animates it only as one bare Svg, so a moving wallpaper is
// one layer (see pictures.ts for the limits and motion.ts for why motion comes in gusts).

const SCENE = 'wallpaper'
// the session list's width in points
const LIST_PT = 259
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
  /** How smooth and how often the motion plays, 0 to 100 (motion.ts `timingOf`). */
  quality?: number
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
  /** The app's window when the editor opened, in points; null when it can't be measured. */
  win?: { w: number; h: number } | null
  /** The app window's drawing area, for the aspect choice that fits this screen; null when it can't be measured. */
  screen?: { w: number; h: number } | null
  /** Characters the last conversion left for stickers. */
  stickerRoom?: number
  // characters the photo gives up so its motion fits in one moving picture (fitMotion)
  motionRoom?: number
  /** The chat that designs a sticker with Claude, the design it wrote last, and the text in its box. */
  designChat?: Line[]
  designDraft?: Drawn
  designThinking?: boolean
  designInput?: string
  /** A photo being cut out into a sticker, and why the last one could not be. */
  cutting?: boolean
  cutNote?: string
}
let edit: Edit | undefined

// Every redraw of this plugin's drawings runs both the Backdrop and the Wallpapers panel again, and drawing
// the panel again puts each text box back to the text the plugin last heard, so letters typed meanwhile
// were lost every gust. A redraw for the background alone (the gust clock) reuses the panel's last drawing.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let paneTree: any
let backdropOnlyAt = 0
// where the frame was when the drag now under way began (drag.ts numbers each drag)
let dragFrom: { drag?: number; panX: number; panY: number } | undefined
// the preview with its stickers and the chat glass, kept while nothing it is drawn from changes: the panel is
// drawn again for each step of a drag over the map, and the engine runs the plugin's code slowly
let previewMemo: { key: string; svg: string } | undefined
// a number for each design object, so the preview's key changes when a sticker's design is replaced
const designIds = new WeakMap<object, number>()
let designCount = 0
const designId = (o: object | undefined): number => {
  if (!o) return 0
  let n = designIds.get(o)
  if (n === undefined) designIds.set(o, (n = ++designCount))
  return n
}
// Work that may take a while (a file dialog, converting a photo, a model call) runs after the press or message
// that asked for it has returned: the engine gives each handler a short budget of its own time, and one that
// overruns it may be cut off, leaving the work half done. (It did not fix + New wallpaper never opening the
// editor: that was the conversion itself running for about 40 s inside the engine, now host.ts convertOutside.)
function later($: Api, work: () => Promise<unknown>): void {
  $.clock.after(0, () => { void work().catch(() => undefined).finally(() => redraw($)) })
}

function redraw($: Api): void {
  backdropOnlyAt = 0
  $.ui.invalidate('ui.render')
}
function redrawBackdrop($: Api): void {
  backdropOnlyAt = Date.now()
  $.ui.invalidate('ui.render')
}

// Each session draws the background from this module's own `picture`, so a change made in one session
// (a wallpaper chosen or saved, one tried on from the editor, the wallpaper taken off) is published to the
// store, and every other session takes it up within a check. What is published is the picture without its
// stickers, and the stickers beside it: each session draws them with its own context figure. The number
// tells a change apart from the last one seen.
const CHECK_MS = 2000
let shownRev = 0
let checks: { cancel: () => void } | undefined

// the picture showing without its stickers, and those stickers
type Bare = { svg: string; stickers?: readonly Sticker[] }
let bare: Bare | undefined
async function publish($: Api, shown: Bare | undefined): Promise<void> {
  bare = shown
  shownRev = Date.now()
  await keepPicture($, 'shownSvg', shown?.svg ?? '')
  await $.store.set('shownStickers', shown?.stickers ?? [])
  await $.store.set('shownRev', shownRev)
}

// The store holds 4 MiB in all, and a sharp still is some 2,000,000 characters, kept twice (the background and
// what is handed to the other sessions), so a picture past STORE_MAX goes to a file and the store keeps its path
const STORE_MAX = 400000
async function keepPicture($: Api, key: 'svg' | 'shownSvg', svg: string): Promise<void> {
  if (svg.length <= STORE_MAX) { await $.store.set(key, svg); return }
  const file = `${workDir()}/${key}.svg`
  await $.fs.write(file, svg)
  await $.store.set(key, { file, at: Date.now() })
}
async function pictureFrom($: Api, key: 'svg' | 'shownSvg'): Promise<string | undefined> {
  const kept = (await $.store.get(key)) as unknown
  if (typeof kept === 'string') return kept
  const file = (kept as { file?: unknown } | undefined)?.file
  if (typeof file !== 'string') return undefined
  return $.fs.read(file).then((t: unknown) => String(t), () => undefined)
}

async function takeShown($: Api): Promise<void> {
  const rev = await $.store.get('shownRev')
  if (typeof rev !== 'number' || rev === shownRev) return
  shownRev = rev
  // a picture this session is trying on stays until its editor is done
  if (beforePreview !== undefined) return
  const svg = await pictureFrom($, 'shownSvg')
  if (svg === undefined) return
  const stickers = ((await $.store.get('shownStickers')) ?? []) as Sticker[]
  // this session's own figure, and the designs as they are now (another session may have changed one)
  await readContext($)
  await loadDesigns($, homeDir())
  movingFull = undefined
  if (!svg) {
    picture = undefined
    await $.theme.clear()
  } else {
    bare = { svg, stickers }
    picture = dressed(svg, stickers)
    await setUnderlay($, await $.store.get('current'), picture).catch(() => undefined)
    await $.theme.set(lookOf(picture))
  }
  redraw($)
}


// ---- context stickers (stickers.ts) ----

// the stickers the person designed with Claude or cut out of photos, kept in ~/.claude/wallpapers/stickers
// as <id>.json
const designs = new Map<string, Design>()
const designDir = (home: string): string => `${libDir(home)}/stickers`

async function loadDesigns($: Api, home: string): Promise<void> {
  const found: Design[] = []
  let names: string[] = []
  try { names = (await $.fs.list(designDir(home))).map((f: { name: string }) => f.name).filter((n: string) => n.endsWith('.json')) } catch { return }
  for (const n of names.sort()) {
    try {
      const d = JSON.parse(await $.fs.read(`${designDir(home)}/${n}`)) as Design
      if (d.id && (d.template || d.photo?.length)) found.push(d)
    } catch {
      // a broken design is left out
    }
  }
  // replaced in one go, so nothing is drawn meanwhile without its design
  designs.clear()
  for (const d of found) designs.set(d.id, d)
}

// a picture with its stickers on it, showing the context as it is now, as the app will draw it
function dressed(svg: string, stickers?: readonly Sticker[]): string {
  if (!stickers?.some(s => s.on)) return svg
  const { W, H } = sizeOf(svg)
  return dress(svg, stickerGroup(stickers, liveUsed, W, H, designs))
}

// the design chat's model; with a reference photo it runs as the plugin's designer agent, which can see it
const DESIGN_MODEL = 'claude-opus-5-5'
const DESIGNER = 'sticker-designer'
// answers awaited from designer agents, by agent id; the agent's turn.complete settles them
const designerAnswers = new Map<string, (text: string) => void>()

// asks the designer agent and waits for its answer (at most 10 minutes); its model is the one it was registered
// with, since a spawn's own model takes only an alias (sonnet, opus, haiku, fable) and refuses a full id
async function askDesigner($: Api, prompt: string): Promise<string> {
  const spawned = await $.agent.spawn({ prompt, subagentType: `desktop-wallpaper:${DESIGNER}`, description: 'Design a sticker', cwd: designDir(homeDir()) })
  if (spawned.deny !== undefined || !spawned.agentId) return `(No answer: ${spawned.deny ?? 'the designer did not start'})`
  const id = spawned.agentId
  return await new Promise<string>(resolve => {
    const timer = $.clock.after(600000, () => { designerAnswers.delete(id); resolve('(No answer: the designer took too long.)') })
    designerAnswers.set(id, text => { timer.cancel(); designerAnswers.delete(id); resolve(text) })
  })
}

// the image the designer looks at for a photo: the cut-out kept when it was made, or, for a photo made
// before those were kept, one drawn again from its runs; a string starting with "!" says why there is none
async function referenceOf($: Api, d: Design): Promise<string> {
  const png = `${designDir(homeDir())}/${d.id}.png`
  if (await $.fs.exists(png)) return png
  if (!d.photo?.length) return '!That photo has no picture.'
  await ensureFolder($, workDir())
  const why = await pngFromBmp($, toBase64(bmpOfPhoto({ w: d.w, h: d.h, paths: d.photo })), workDir(), png)
  return why ? `!${why}` : png
}

// the size of a PNG, which the parts of a photo are traced in (it is kept at byte 16)
async function pngSize($: Api, png: string): Promise<{ w: number; h: number }> {
  const head = fromBase64(((await $.fs.read(png, { as: 'bytes', offset: 16, length: 8 })) as { base64: string }).base64)
  const at = (i: number): number => ((head[i] ?? 0) << 24) | ((head[i + 1] ?? 0) << 16) | ((head[i + 2] ?? 0) << 8) | (head[i + 3] ?? 0)
  return { w: at(0), h: at(4) }
}

// runs a drawing program for every few percent and keeps its pictures, coarser when they take too much room
async function framesOf($: Api, program: string, photo: Design | undefined, seen: { w: number; h: number } | undefined): Promise<Frames | string> {
  let ref: Reference | undefined
  if (photo?.photo && seen) ref = { w: photo.w, h: photo.h, rgba: toBase64(pixelsOf({ w: photo.w, h: photo.h, paths: photo.photo })), seenW: seen.w, seenH: seen.h }
  for (const size of [1, 0.8, 0.6, 0.45]) {
    const pictures = readPictures(await runIsolated($, scriptOf(program, ref, size), workDir()))
    if (typeof pictures === 'string') return pictures
    const made = pictures.map(px => photoFromPixels(px))
    if (made.some(m => m && charsOf(m) > PHOTO_CHARS * 1.3)) continue
    return { w: pictures[0]!.width, h: pictures[0]!.height, list: made.map((m, i) => ({ at: FRAME_AT[i]!, paths: m?.paths ?? [] })) }
  }
  return 'the pictures are too detailed to fit; draw with fewer colours and less noise'
}

// one turn of the design chat; the reply's ```svg block becomes the draft shown in the editor
async function designSend($: Api, e: Edit, text: string): Promise<void> {
  const log = (e.designChat ??= [])
  log.push({ who: 'you', text })
  e.designThinking = true
  redraw($)
  // the chat runs on a text-only model, so the person's cut-out photos are described (id, size, colours by
  // tone), with the sticker selected and the design so far
  // the reference is the photo of the sticker selected, if it is a photo sticker; else words alone
  const picked = e.stickers?.find(x => x.id === e.picked)
  const ref = picked?.art.startsWith('photo:') ? designs.get(picked.art.slice(6)) : undefined
  const now = designContext(designs, ref?.photo?.length ? ref : undefined, picked, e.designDraft)
  const talk = log.slice(-10).map(l => `${l.who === 'you' ? 'Person' : 'You'}: ${l.text}`).join('\n')
  let reply = ''
  // what was wrong with a reply that could not be used goes back to Claude to fix, twice at most
  let wrong = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    const again = wrong ? `\n\nYour last reply was:\n${reply}\n\nIt could not be used: ${wrong}. Reply again in full, with that fixed.` : ''
    let seen: { w: number; h: number } | undefined
    try {
      if (ref?.photo?.length) {
        // with a reference photo attached, a designer that can look at it: a subagent that reads its image
        const image = await referenceOf($, ref)
        if (image.startsWith('!')) throw new Error(image.slice(1))
        seen = await pngSize($, image)
        reply = await askDesigner($, `${now}\n\nThe reference photo's image: ${image} (W = ${seen.w}, H = ${seen.h} px)\n\nConversation:\n${talk}\n\nReply to the person's last message.${again}`)
      } else {
        const r = (await $.model.complete({ model: DESIGN_MODEL, system: DESIGN_SYSTEM, prompt: `${now}\n\nConversation:\n${talk}${again}\n\nYou:`, maxTokens: 12000, timeoutMs: 240000 })) as unknown as { isAnswered?: boolean; text?: string; reason?: string }
        reply = r.isAnswered && r.text ? r.text : `(No answer: ${r.reason ?? 'unknown'})`
      }
    } catch (err) {
      reply = `(No answer: ${err instanceof Error ? err.message : String(err)})`
    }
    wrong = ''
    const block = /```(?:svg|xml)?\s*(<svg[\s\S]*?<\/svg>)\s*```/i.exec(reply)
    if (!block) break
    const read = readDesign(block[1] ?? '')
    const stray = 'error' in read ? undefined : unknownPhoto(read.template, designs)
    if ('error' in read) { wrong = read.error; continue }
    if (stray) { wrong = `it places a photo with id ${stray}, which is not one of theirs`; continue }
    let drawn: Drawn = read
    if (read.template.includes('data-frames=')) {
      // a design changed around its program may leave the program out: it stays as it was
      const before = currentOf(designs, picked, e.designDraft)
      const program = /```(?:js|javascript)\s*([\s\S]*?)```/i.exec(reply)?.[1]?.trim() ?? before?.program
      if (!program) { wrong = 'it has data-frames but no ```js program'; continue }
      const frames = program === before?.program && before.frames ? before.frames : await framesOf($, program, ref, seen)
      if (typeof frames === 'string') { wrong = `its program failed: ${frames}`; continue }
      drawn = { ...read, program, frames }
    }
    e.designDraft = drawn
    break
  }
  reply = reply.replace(/```[\s\S]*?```/g, '').trim()
  if (wrong) reply = `${reply}\n(That design did not work: ${wrong}.)`
  log.push({ who: 'claude', text: reply || 'Here it is.' })
  e.designThinking = false
  redraw($)
}

// sends what is written in the design chat's box
async function sendDesign($: Api, e: Edit): Promise<void> {
  const text = (e.designInput ?? '').trim()
  if (!text || e.designThinking) return
  e.designInput = ''
  await designSend($, e, text)
}

// keeps the draft as one of the person's designs and puts it on the wallpaper
async function keepDesign($: Api, e: Edit, onPicked = false): Promise<void> {
  const d = e.designDraft
  if (!d) return
  const home = homeDir()
  // applied to a photo sticker, the look becomes that photo's own: kept in the photo's file and shown as its
  // Designed form, so the sticker stays the same photo
  const target = onPicked ? e.stickers?.find(x => x.id === e.picked) : undefined
  const photo = target?.art.startsWith('photo:') ? designs.get(target.art.slice(6)) : undefined
  if (target && photo) {
    const kept: Design = { ...photo, look: d }
    await ensureFolder($, designDir(home))
    await $.fs.write(`${designDir(home)}/${photo.id}.json`, JSON.stringify(kept))
    designs.set(photo.id, kept)
    target.show = 'look'
    target.on = true
    e.stickerRev = (e.stickerRev ?? 0) + 1
    e.designDraft = undefined
    return
  }
  const id = `${Date.now()}`
  const design: Design = { id, name: `My sticker ${designs.size + 1}`, ...d }
  await ensureFolder($, designDir(home))
  await $.fs.write(`${designDir(home)}/${id}.json`, JSON.stringify(design))
  designs.set(id, design)
  // "Apply to …": the selected sticker takes the new design where it is, at its size and tilt
  const st = onPicked ? e.stickers?.find(x => x.id === e.picked) : undefined
  if (st) {
    st.art = `custom:${id}`
    st.show = undefined
    st.on = true
    e.stickerRev = (e.stickerRev ?? 0) + 1
  } else addSticker(e, `custom:${id}`)
  // a kept draft is done with: the next request starts from the sticker it became
  e.designDraft = undefined
}

// cuts the subject out of a photo the person picks and adds it as a sticker that shows the context used;
// the cut-out is made smaller until it takes at most PHOTO_CHARS, since it shares the picture's room
const PHOTO_CHARS = 12000

/**
 * Cuts the subject out of a photo and keeps it as one of the person's designs.
 *
 * @param limit - The most characters the cut-out may take; it is made smaller until it fits.
 * @returns The design, or why it could not be made.
 */
async function makePhotoDesign($: Api, photo: string, limit = PHOTO_CHARS): Promise<Design | string> {
  const w = workDir(), png = `${w}/cutout.png`, bmp = `${w}/cutout.bmp`
  const home = homeDir()
  const id = `${Date.now()}`
  let made: PhotoPaths | undefined
  for (const side of [200, 160, 128, 100, 80, 64, 48]) {
    const why = side === 200 ? await cutOut($, photo, png, bmp, side) : await resizeCutOut($, png, bmp, side)
    if (why) return why
    // the cut-out at a size Claude can look at, for designing from it
    if (side === 200) { await ensureFolder($, designDir(home)); await keepReference($, png, `${designDir(home)}/${id}.png`) }
    const size = (await $.fs.stat(bmp)).size as number
    let b64 = ''
    for (let at = 0; at < size; at += 3 * 1024 * 1024) b64 += ((await $.fs.read(bmp, { as: 'bytes', offset: at, length: 3 * 1024 * 1024 })) as { base64: string }).base64
    const px = readBmp(fromBase64(b64))
    if (typeof px === 'string') return px
    made = photoFromPixels(px)
    if (!made) return 'Nothing was left after cutting out that photo.'
    if (charsOf(made) <= limit) break
  }
  if (!made || charsOf(made) > limit) return 'That cut-out is too detailed to fit as a sticker, even at its smallest. Try a simpler photo.'
  const count = [...designs.values()].filter(d => d.photo).length
  const design: Design = { id, name: `Photo ${count + 1}`, w: made.w, h: made.h, photo: made.paths }
  await ensureFolder($, designDir(home))
  await $.fs.write(`${designDir(home)}/${id}.json`, JSON.stringify(design))
  designs.set(id, design)
  return design
}

// the editor's "Cut out a photo…": the person picks the photo
async function addPhotoSticker($: Api, e: Edit): Promise<void> {
  const photo = await pickPhoto($)
  if (!photo) return
  e.cutting = true
  e.cutNote = undefined
  redraw($)
  try {
    const made = await makePhotoDesign($, photo)
    if (typeof made === 'string') e.cutNote = made
    else addSticker(e, `photo:${made.id}`)
  } catch (err) {
    e.cutNote = `Failed: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    e.cutting = false
  }
}

// how a sticker looks as the context fills: side by side at 0, 25, 50, 75 and 100%, each with its share
// written under it, on a mid grey that dark and light parts both show on
const SAMPLE_AT = [0, 25, 50, 75, 100]
function samplesOf(draw: (used: number) => Art | undefined): string | undefined {
  const arts = SAMPLE_AT.map(u => draw(u))
  if (arts.some(a => !a)) return undefined
  const H = Math.max(...arts.map(a => a!.h)), gap = Math.round(H * 0.18), label = Math.max(8, Math.round(H * 0.13))
  let x = 0, body = ''
  arts.forEach((a, i) => {
    body += `<g transform="translate(${x} ${(H - a!.h) / 2})">${a!.body}</g>` + figure(SAMPLE_AT[i]!, x + a!.w / 2, H + gap * 0.6 + label / 2, label, '#c9cdd8')
    x += a!.w + gap
  })
  const W = x - gap, total = H + gap * 0.6 + label + 4, pad = Math.round(H * 0.08)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${W + pad * 2} ${total + pad * 2}"><rect x="${-pad}" y="${-pad}" width="${W + pad * 2}" height="${total + pad * 2}" rx="${pad}" fill="#4a5068"/>${body}</svg>`
}

function draftPreview(d: Drawn): string {
  return samplesOf(u => fromTemplate(d, u, designs)) ?? ''
}

// reads how much of this session's context is used; true when that changed
async function readContext($: Api): Promise<boolean> {
  const pct = (await $.session.usage().catch(() => undefined))?.context?.percent
  if (typeof pct !== 'number') return false
  const used = Math.max(0, Math.min(100, Math.round(pct)))
  if (used === liveUsed) return false
  liveUsed = used
  return true
}

// reads how much of the context is used; when it changed and the wallpaper showing has a sticker on,
// draws the wallpaper again with the new figure
async function refreshContext($: Api): Promise<void> {
  if (!(await readContext($))) return
  if (edit?.stickers?.some(st => st.on)) { edit.stickerRev = (edit.stickerRev ?? 0) + 1; redraw($) }
  await redrawStickers($)
}

// draws the wallpaper showing again with its stickers as they are now (the context now, the sticker
// designs of this version), when it has any on
async function redrawStickers($: Api, always = false): Promise<void> {
  const live = (list?: readonly Sticker[]) => !!list?.some(st => st.on)
  // a picture being tried on the background stays until the editor is done
  if (beforePreview !== undefined) return
  const home = homeDir()
  const current = await $.store.get('current')
  const entry = typeof current === 'string' ? (await listEntries($, home)).find(x => x.id === current) : undefined
  if (!entry || (!always && !live(entry.stickers))) return
  const base = (await $.fs.read(`${libDir(home)}/${entry.id}.svg`)).trim()
  const plain = motionOf(entry).length > 0 ? withMotion(base, motionOf(entry), entry.quality) : base
  const full = dressed(plain, entry.stickers)
  if (problemWith(full)) return
  bare = { svg: plain, stickers: entry.stickers }
  await keepPicture($, 'svg', full)
  thumbs.delete(entry.id)
  if (full.includes('data-motion="1"')) {
    // the next gust starts from the new picture, and what shows now takes it at once
    movingFull = full
    picture = picture?.startsWith('<svg data-rest="1"') ? restOf(full) : full
  } else picture = full
  redraw($)
}

// the most characters the stickers that are on take as the context fills
function stickerChars(e: Edit): number {
  if (!e.stickers?.some(s => s.on)) return 0
  const W = e.result?.width ?? 1600, H = e.result?.height ?? 1000
  return Math.max(...[0, 20, 45, 70, 95, 100].map(used => stickerGroup(e.stickers!, used, W, H, designs).length))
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

// how wide (in the picture's cells) the small picture is that the converter makes with each conversion, for the
// editor and the list, as wide as the one shrunk inside Claude Code before (thumbnail 160)
const PREVIEW_CHARS = 160

// One conversion of an editor's photo at a time, the last one with the frame as it is when it starts. A still takes
// a second or two to convert, and a zoom started one that, when it ended, put the frame back where it was before a
// drag made meanwhile (it kept the frame it began with), so the part shown could not be moved after zooming (12-16).
// A change made while one runs converts once more after it; a frame changed during a run is left as it is.
const converting = new WeakMap<Edit, Promise<void>>()
const convertAgain = new WeakSet<Edit>()
function reconvert($: Api, e: Edit): Promise<void> {
  const running = converting.get(e)
  if (running) {
    convertAgain.add(e)
    return running
  }
  const run = (async () => {
    try {
      let stale = false
      do {
        convertAgain.delete(e)
        stale = await convertOnce($, e)
      } while (stale || convertAgain.has(e))
    } finally {
      converting.delete(e)
    }
  })()
  converting.set(e, run)
  return run
}

// returns whether the frame changed while it ran (then its picture is already out of date)
async function convertOnce($: Api, e: Edit): Promise<boolean> {
  const w = workDir()
  const f = e.frame
  const moving = e.moving
  const chars = stickerChars(e)
  e.stickerRoom = chars
  const bmp = `${w}/edit.bmp`, room = roomFor(chars + (e.moving ? e.motionRoom ?? 0 : 0), e.moving)
  // on macOS the converter runs outside Claude Code (host.ts convertOutside); a failure there answers { error }
  const out = await convertOutside($, { op: 'convert', bmp, frame: f, moving: e.moving, room, preview: PREVIEW_CHARS })
  const { result, info }: { result?: Converted; info: Awaited<ReturnType<typeof convertPhoto>>['info'] } = !out
    ? await convertPhoto($, bmp, f, e.moving, room)
    : out.info ? out : { info: { panX: f.panX, panY: f.panY, srcW: 0, srcH: 0, ms: 0, error: String(out.error) } }
  const stale = e.frame !== f || e.moving !== moving
  if (!stale) e.frame = { ...f, panX: info.panX, panY: info.panY }
  if (info.srcW) { e.srcW = info.srcW; e.srcH = info.srcH }
  e.ms = info.ms
  if (result) {
    const svg = result.svg
    e.result = result
    // the surface keeps an Svg it has drawn under the same key, so the key changes with each result
    // a sharp still is some 2,000,000 characters, too many to shrink inside Claude Code, so the converter makes
    // the preview with it; the converter inside Claude Code (no outside one) still has the picture shrunk here
    e.preview = result.preview ?? thumbnail(svg, 160)
    e.rev += 1
    e.note = undefined
  } else {
    e.result = undefined
    e.note = info.error ?? 'This photo is too detailed to convert. Zoom in or pick another.'
  }
  return stale
}

// The app moves a background only when it is one SVG of at most MAX_CHARS characters, and the photo is converted
// to fill nearly all of that, so many effects (or a big custom one) and a sticker can push the moving picture over
// it; then the wallpaper could be saved but not put on (12-15: Wallpaper 6, 134,252 characters). Instead the photo
// is converted again a little simpler until the picture with its motion and stickers fits.
// Returns whether it fits and whether the photo was made simpler.
async function fitMotion($: Api, e: Edit): Promise<{ fits: boolean; simpler: boolean }> {
  let simpler = false
  if (!e.moving || !e.effects?.length) return { fits: true, simpler }
  for (let i = 0; i < 4 && e.result; i++) {
    const still = e.result.svg.replace(/^<svg /, `<svg data-glass="${e.gblur} ${e.gop}" `)
    const svg = dressed(withMotion(still, e.effects, e.quality), e.stickers)
    const over = svg.length - MAX_CHARS
    if (over <= 0) return { fits: !problemWith(svg), simpler }
    e.motionRoom = (e.motionRoom ?? 0) + over + 1500
    await reconvert($, e)
    simpler = true
  }
  return { fits: false, simpler }
}

// loads a photo into the editor with the given settings (editing a saved wallpaper) or the defaults
async function loadPhoto($: Api, path: string, base: Partial<Edit> = {}): Promise<string> {
  const w = workDir()
  const bmp = `${w}/edit.bmp`
  // the JPEG is kept with the wallpaper so Edit can reopen it later
  const failed = await preparePhoto($, path, bmp, `${w}/edit-photo.jpg`)
  if (failed !== undefined) return `Couldn't read that photo: ${failed}`
  const outside = await convertOutside($, { op: 'overview', bmp, width: 160 })
  const overviewSvg: string | undefined = outside ? outside.svg : await overviewOf($, bmp)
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
  redraw($)
  return e.result ? `Photo loaded (${e.ms ?? 0} ms).` : (e.note ?? 'Not converted.')
}

// `moving`: the choice made first (12-15): with motion the picture is one SVG of the app's 131,072 characters;
// a photo alone is drawn as many stacked layers, several times sharper
async function choosePhoto($: Api, given?: string, moving = true): Promise<string> {
  const unsupported = await canMakeWallpapers($)
  if (unsupported) return unsupported
  const path = given ?? (await pickPhoto($))
  if (!path) return 'No photo chosen.'
  return loadPhoto($, path, { moving })
}

// reopens a saved wallpaper in the editor with the photo and settings it was made with
async function editEntry($: Api, home: string, id: string): Promise<string> {
  const entry = (await listEntries($, home)).find(x => x.id === id)
  if (!entry) return 'That wallpaper is gone.'
  if (!entry.photo) return `${entry.name} was made before photos were kept, so it can't be edited. Make it again with + New wallpaper.`
  const s0 = entry.settings
  return loadPhoto($, `${libDir(home)}/${entry.photo}`, {
    entryId: entry.id, name: entry.name, analysis: entry.analysis, analysisText: entry.analysisText, effects: entry.effects, quality: entry.quality, stickers: entry.stickers?.filter(st => artOf(st.art, 0, designs)),
    ...(s0 ? { frame: s0.frame, gblur: s0.gblur, gop: s0.gop, moving: s0.moving } : {}),
  })
}

// saves the editor's picture over the wallpaper being edited, or as a new one
// The last "Save and use", so it can be taken back when the wallpaper looks worse on the background than it did in
// the editor (asked 12-16): which wallpaper showed before, and the saved one's files as they were before it was
// saved over (none for a new one, which stays in the list), copied to .work/undo. Kept in the store, small.
type LastSave = { id: string; name: string; before?: string; overwrote: boolean; files: string[]; at: number }
const undoFiles = (id: string) => [`${id}.json`, `${id}.svg`, `${id}.thumb.svg`, `${id}.photo.jpg`]

async function keepForUndo($: Api, home: string, id: string, overwriting: boolean, name: string): Promise<void> {
  const before = await $.store.get('current')
  const files: string[] = []
  if (overwriting) {
    const dir = `${workDir()}/undo`
    await ensureFolder($, dir)
    for (const f of undoFiles(id)) {
      if (!(await $.fs.exists(`${libDir(home)}/${f}`))) continue
      await copyFile($, `${libDir(home)}/${f}`, `${dir}/${f}`)
      files.push(f)
    }
  }
  const last: LastSave = { id, name, before: typeof before === 'string' ? before : undefined, overwrote: overwriting, files, at: Date.now() }
  await $.store.set('lastSave', last)
}

async function undoLastSave($: Api, home: string): Promise<string> {
  const last = (await $.store.get('lastSave')) as LastSave | undefined
  if (!last) return 'Nothing to undo.'
  await $.store.delete('lastSave')
  if (last.overwrote) {
    for (const f of last.files) await copyFile($, `${workDir()}/undo/${f}`, `${libDir(home)}/${f}`)
    // a file the save added (a list picture the old one did not have) goes to the Trash
    const added = []
    for (const f of undoFiles(last.id).filter(f => !last.files.includes(f))) {
      if (await $.fs.exists(`${libDir(home)}/${f}`)) added.push({ path: `${libDir(home)}/${f}`, name: `wallpaper-undo-${f}` })
    }
    await trash($, added)
    thumbs.delete(last.id)
  }
  if (last.before && (await listEntries($, home)).some(x => x.id === last.before)) return useEntry($, home, last.before)
  // nothing showed before: the background goes off, as /wallpaper-off does
  picture = undefined
  await $.store.delete('svg')
  await $.store.delete('current')
  await publish($, undefined)
  await $.theme.clear()
  redraw($)
  return 'Background turned off, as it was.'
}

async function saveEdit($: Api, home: string, asNew = false): Promise<string> {
  const e = edit
  if (!e?.result) return 'Nothing to save.'
  // the saved picture must fit with its motion, or it could not be put on the background
  await fitMotion($, e)
  if (!e.result) return 'Nothing to save.'
  const svg = e.result.svg.replace(/^<svg /, `<svg data-glass="${e.gblur} ${e.gop}" `)
  const entries = await listEntries($, home)
  const old = !asNew && e.entryId ? entries.find(x => x.id === e.entryId) : undefined
  const id = old?.id ?? String(Date.now())
  // what showed before and the saved wallpaper as it was, for Undo (a repair saving over itself is not a save)
  if (!repairing) await keepForUndo($, home, id, !!old, e.name?.trim() || old?.name || 'the new wallpaper')
  const settings: Settings = { frame: e.frame, gblur: e.gblur, gop: e.gop, moving: e.moving }
  // a still wallpaper drops its motion
  const effects = e.moving ? (e.effects ?? old?.effects ?? []) : []
  const entry: Entry = { id, name: e.name?.trim() || old?.name || `Wallpaper ${entries.length + 1}`, effects, photo: `${id}.photo.jpg`, settings, analysis: e.analysis ?? old?.analysis, analysisText: e.analysisText ?? old?.analysisText, stickers: e.stickers?.length ? e.stickers : undefined, motionOff: effects.length > 0 ? old?.motionOff : undefined, quality: effects.length > 0 && e.quality !== undefined && e.quality !== DEFAULT_QUALITY ? e.quality : undefined }
  await copyFile($, `${workDir()}/edit-photo.jpg`, `${libDir(home)}/${id}.photo.jpg`)
  await saveEntry($, home, entry, svg)
  // the list's picture, so a sharp still is not shrunk inside Claude Code each time the list is drawn
  if (e.preview) await $.fs.write(`${libDir(home)}/${id}.thumb.svg`, e.preview)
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
  'colours in the region move; pivot bottom for things held at the bottom like flowers, top for hair or a hem), ripple',
  '(water lies over the whole picture and sloshes: soft swells glide across and the picture bends under them, without',
  'ever resting; it always covers the whole picture, so give it the region 0 0 1 1).',
  'Strength: subtle (0.6), normal (1), strong (1.6), or any number between 0.02 and 4 for finer steps. At most 6 effects; they move together in short gusts to spare the computer (ripple never rests).',
  'Do what the person asks, whatever they imagine; never answer that a motion cannot be done or offer something',
  'else instead. When no kind above fits (something new appearing or moving: birds, rain, snow, a fish, a sweep of',
  'light, falling stars, words, anything), draw it yourself as a custom effect: {"kind":"custom","region":{"x":0,"y":0,',
  '"w":1,"h":1},"svg":"<shapes>","css":"<keyframes and rules>"}. Custom rules: shapes in the picture\'s own units (its',
  'size is given below, origin top-left), plain SVG only (g, path, circle, ellipse, rect, line, polyline, polygon,',
  'defs, linearGradient, radialGradient, stop, clipPath, mask, filter primitives other than feImage); no pictures,',
  'links (no href), scripts, event attributes or nested svg; start every class, id and keyframes name with c and the',
  'effect\'s number (c3...); every animation plays once in one gust: total length at most 3.6 s with fill-mode both,',
  'looking at 0% and 100% exactly like the still picture (hidden, or back where it started); step it with steps() at',
  'about 8 a second unless it must glide; svg and css together under 9,000 characters.',
  'When asked for more or less of something (calmer, gentler, slower, softer, stronger, bigger, more, fewer), always',
  'change it in that direction, however far it already is: never reply that it is already the weakest or strongest, or',
  'leave it as it was. Go past the named steps with a number (below 0.6 is gentler than subtle, above 1.6 stronger',
  'than strong), and for a custom effect rewrite its svg and css (fainter, smaller, slower or fewer). Every such',
  'request ends with a changed list.',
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
  redraw($)
  const size = e.result ? `\n\nThe picture is ${e.result.width} x ${e.result.height} units.` : ''
  const context = `${contextOf(e)}${size}\n\nMotion chosen so far:\n${JSON.stringify(e.effects ?? [])}`
  const talk = log.slice(-12).map(l => `${l.who === 'you' ? 'Person' : 'You'}: ${l.text}`).join('\n')
  let reply: string
  try {
    // Opus, with room to write: a custom effect is a small drawing with its animation
    const r = (await $.model.complete({ model: DESIGN_MODEL, system: CHAT_SYSTEM, prompt: `${context}\n\nConversation:\n${talk}\n\nYou:`, maxTokens: 8000, timeoutMs: 240000 })) as unknown as { isAnswered?: boolean; text?: string; reason?: string }
    reply = r.isAnswered && r.text ? r.text : `(No answer: ${r.reason ?? 'unknown'})`
  } catch (err) {
    reply = `(No answer: ${err instanceof Error ? err.message : String(err)})`
  }
  const block = /```json\s*([\s\S]*?)```/.exec(reply)
  if (block) {
    try {
      const list = (JSON.parse(block[1] ?? '{}') as { effects?: Effect[] }).effects
      if (Array.isArray(list)) {
        e.proposal = list.slice(0, 6)
        // a custom effect the background would refuse is said so in the chat rather than dropped quietly
        const bad = e.proposal.map((fx, k) => fx.kind === 'custom' ? customProblem(fx) && `effect ${k + 1}: ${customProblem(fx)}` : undefined).filter(Boolean)
        if (bad.length) reply += `\n\n(This custom motion can't be drawn as written: ${bad.join('; ')}. Ask again and Claude will redraw it.)`
      }
    } catch {
      // a block that isn't JSON changes nothing
    }
    reply = reply.replace(block[0], '').trim()
  }
  log.push({ who: 'claude', text: reply || 'Here is the change.' })
  e.thinking = false
  redraw($)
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
  redraw($)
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
  redraw($)
}

// shows the editor's picture with its motion on the real background before it is saved; what was there
// before comes back on Back or Cancel. Its stickers stay as they were last saved: changes to them show in the
// editor's preview alone, since the side panel covers part of the background while the editor is open
let beforePreview: string | undefined
let beforeBare: Bare | undefined
async function previewEdit($: Api, e: Edit, quiet = false): Promise<void> {
  if (!e.result) return
  const fit = await fitMotion($, e)
  if (fit.simpler && fit.fits) (e.chat ??= []).push({ who: 'claude', text: 'The photo was converted a little simpler so all of this motion fits in one moving picture.' })
  if (!e.result) return
  const still = e.result.svg.replace(/^<svg /, `<svg data-glass="${e.gblur} ${e.gop}" `)
  const saved = e.entryId ? (await listEntries($, homeDir())).find(x => x.id === e.entryId)?.stickers : undefined
  const plain = e.moving && e.effects?.length ? withMotion(still, e.effects, e.quality) : still
  const svg = dressed(plain, saved)
  const log = (e.chat ??= [])
  if (problemWith(svg)) {
    log.push({ who: 'claude', text: `That does not fit (${svg.length.toLocaleString('en-US')} of ${MAX_CHARS.toLocaleString('en-US')} characters). Ask for fewer effects or smaller areas, or turn a sticker off.` })
  } else {
    if (beforePreview === undefined) { beforePreview = picture ?? ''; beforeBare = bare }
    picture = svg
    await $.theme.set(lookOf(svg))
    await publish($, { svg: plain, stickers: saved })
    if (!quiet) log.push({ who: 'claude', text: `It is on your background now (not saved yet; chat glass: blur ${e.gblur} px, shade ${Math.round(e.gop * 100)}%). Tell me what to change, or press Save.` })
  }
  redraw($)
}

async function endPreview($: Api): Promise<void> {
  if (beforePreview === undefined) return
  picture = beforePreview || undefined
  beforePreview = undefined
  if (picture) await $.theme.set(lookOf(picture))
  await publish($, picture ? beforeBare ?? { svg: picture } : undefined)
  // the context may have grown while the picture was tried on
  await redrawStickers($)
  redraw($)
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
  /** How smooth and how often the motion plays, 0 to 100; absent for the default (motion.ts `timingOf`). */
  quality?: number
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
// the part of the picture that shows in the conversation with nothing else open: what the rectangle on the
// whole photo marks and what "How it will look" draws
function sectionOf(e: Edit): Shown {
  return e.win ? sectionPart(e.frame.aspect, e.win, LIST_PT) : { x: 0, y: 0, w: 1, h: 1 }
}

function mapWithFrame(e: Edit): string | undefined {
  if (!e.overview || !e.srcW) return undefined
  const m = /viewBox="0 0 (\d+) (\d+)"/.exec(e.overview)
  const W = Number(m?.[1] ?? 160), H = Number(m?.[2] ?? 100)
  const b = frameBox(e)
  const x = b.x * W, y = b.y * H, w = b.w * W, h = b.h * H
  const f = (n: number) => n.toFixed(1)
  const end = e.overview.lastIndexOf('</svg>')
  const l = listBox(e)
  const list = l && l.w > 0
    ? `<rect x="${f(l.x * W)}" y="${f(l.y * H)}" width="${f(l.w * W)}" height="${f(l.h * H)}" fill="#4a8cff" fill-opacity=".45" stroke="#4a8cff" stroke-width="1"/>`
    : ''
  return e.overview.slice(0, end) +
    `<path fill="#000" fill-opacity=".45" fill-rule="evenodd" d="M0 0H${W}V${H}H0Z M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}Z"/>` + list +
    `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="none" stroke="#fff" stroke-width="1"/>` + e.overview.slice(end)
}

// the part that will show, in fractions of the whole photo
// how far the frame can move on the whole photo, in fractions of it, left/up (negative) and right/down: the
// part that shows is cut from the whole picture's frame, which can move only as far as the photo is larger than
// it (at zoom 1 it covers nearly all of the photo, so it moves only once zoomed in)
// the shape of this screen's Claude window, first among the aspect ratios, so the picture fills it without its
// top and bottom cut off (12-16: a 16:10 picture on a 1366×720 Windows window lost about 8% at each)
function aspectChoices(e: Edit): [string, string][] {
  const fixed: [string, string][] = [['1.6', '16:10 (MacBook)'], ['1.7778', '16:9'], ['1.5', '3:2'], ['2.3333', '21:9']]
  const s = e.screen
  if (!s || s.w <= 0 || s.h <= 0) return fixed
  const here = String(Math.round((s.w / s.h) * 10000) / 10000)
  return [[here, `This screen (${Math.round(s.w)}×${Math.round(s.h)})`], ...fixed.filter(([v]) => v !== here)]
}

function roomOf(e: Edit): { x0: number; x1: number; y0: number; y1: number } {
  const c = cropOf({ width: e.srcW, height: e.srcH, rgba: new Uint8Array(0) }, e.frame)
  return { x0: -c.sx / e.srcW, x1: (e.srcW - c.sx - c.sw) / e.srcW, y0: -c.sy / e.srcH, y1: (e.srcH - c.sy - c.sh) / e.srcH }
}

function frameBox(e: Edit, s: Shown = sectionOf(e)): { x: number; y: number; w: number; h: number } {
  const c = cropOf({ width: e.srcW, height: e.srcH, rgba: new Uint8Array(0) }, e.frame)
  return { x: (c.sx + s.x * c.sw) / e.srcW, y: (c.sy + s.y * c.sh) / e.srcH, w: (s.w * c.sw) / e.srcW, h: (s.h * c.sh) / e.srcH }
}

// the part of the whole photo under the session list, left of the frame, marked on the map (blue) so the
// person sees why the frame stops short of the photo's left edge; none before the window is measured
function listBox(e: Edit): { x: number; y: number; w: number; h: number } | undefined {
  return e.win ? frameBox(e, listPart(e.frame.aspect, e.win, LIST_PT)) : undefined
}

// moves a saved photo or design to the Trash (with the image kept for designing from it) and takes its
// stickers off every wallpaper, the one in the editor and the one showing included
async function deleteDesign($: Api, e: Edit | undefined, id: string): Promise<void> {
  const home = homeDir()
  const arts = [`photo:${id}`, `custom:${id}`]
  const files = []
  for (const ext of ['json', 'png']) {
    const path = `${designDir(home)}/${id}.${ext}`
    if (await $.fs.exists(path)) files.push({ path, name: `sticker-${id}.${ext}` })
  }
  await trash($, files)
  designs.delete(id)
  let names: string[] = []
  try { names = (await $.fs.list(libDir(home))).map((f: { name: string }) => f.name).filter((n: string) => n.endsWith('.json')) } catch { /* no library */ }
  for (const n of names) {
    try {
      const raw = JSON.parse(await $.fs.read(`${libDir(home)}/${n}`)) as Entry
      if (!raw.stickers?.some(st => arts.includes(st.art))) continue
      raw.stickers = raw.stickers.filter(st => !arts.includes(st.art))
      await $.fs.write(`${libDir(home)}/${n}`, JSON.stringify(raw))
    } catch { /* a broken entry is left as it is */ }
  }
  if (e?.stickers?.some(st => arts.includes(st.art))) {
    e.stickers = e.stickers.filter(st => !arts.includes(st.art))
    if (e.picked && !e.stickers.some(st => st.id === e.picked)) e.picked = undefined
    e.stickerRev = (e.stickerRev ?? 0) + 1
  }
  await redrawStickers($, true)
  redraw($)
}

// moves a wallpaper's files to the Trash or Recycle Bin rather than deleting them, so a slip can be undone
let confirmDelete: string | undefined
async function deleteEntry($: Api, home: string, id: string): Promise<void> {
  const files = []
  for (const ext of ['svg', 'json', 'photo.jpg', 'thumb.svg']) {
    const path = `${libDir(home)}/${id}.${ext}`
    if (await $.fs.exists(path)) files.push({ path, name: `wallpaper-${id}.${ext}` })
  }
  await trash($, files)
  thumbs.delete(id)
  if ((await $.store.get('current')) === id) await $.store.delete('current')
  if (edit?.entryId === id) edit = undefined
}

// set while a wallpaper too large to move is made again, so its second try is not repaired again
let repairing = false

// the small picture saved with a sharp still (<id>.thumb.svg), drawn under its layers while they load; kept with
// the first layer of the picture it belongs to (stickers add a layer of their own and change with the context), so
// another picture, tried on in the editor or taken from another session, never gets it
let underlay: { first: string; svg: string } | undefined
// the background last drawn for a still of several layers, answered again while nothing in it changes
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let stillTree: { picture: string; under: string | undefined; tree: any } | undefined
async function setUnderlay($: Api, id: unknown, of: string | undefined): Promise<void> {
  underlay = undefined
  if (typeof id !== 'string' || !of || layersOf(of).length < 3) return
  const file = `${libDir(homeDir())}/${id}.thumb.svg`
  if (await $.fs.exists(file)) underlay = { first: layersOf(of)[0] ?? '', svg: String(await $.fs.read(file)) }
}

// puts a saved wallpaper (its picture with its motion) on the background
async function useEntry($: Api, home: string, id: string): Promise<string> {
  const entry = (await listEntries($, home)).find(e => e.id === id)
  if (!entry) return 'That wallpaper is gone.'
  const base = (await $.fs.read(`${libDir(home)}/${id}.svg`)).trim()
  const plain = motionOf(entry).length > 0 ? withMotion(base, motionOf(entry), entry.quality) : base
  const svg = dressed(plain, entry.stickers)
  const problem = problemWith(svg)
  // a moving wallpaper saved too large for the app (before fitMotion, 12-15) is made again from its kept photo,
  // a little simpler, and saved over itself, rather than refused
  if (problem && svg.length > MAX_CHARS && entry.photo && !repairing) {
    repairing = true
    try {
      await editEntry($, home, id)
      if (edit?.entryId === id && edit.result) return await saveEdit($, home)
    } finally {
      repairing = false
    }
  }
  if (problem) return problem
  await $.fs.write(`${workDir()}/base.svg`, base)
  picture = svg
  await setUnderlay($, id, svg)
  await keepPicture($, 'svg', svg)
  await $.store.set('current', id)
  await $.theme.set(lookOf(svg))
  await publish($, { svg: plain, stickers: entry.stickers })
  redraw($)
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

// rows the desktop draws for an Input past the engine's own count: the desktop wraps the text inside the box and
// grows it to fit, while the engine counts only `rows`, and the box's frame and its button take a few rows more.
// The end of the editor gets this much room, or its last rows (Save, Cancel) cannot be scrolled to (12-12, 12-15:
// a seven-part reading of the photo pushed them out of reach again)
function inputSlack(value: string, rows: number, cols: number): number {
  const w = Math.max(10, cols - 6)
  const cells = (line: string): number => [...line].reduce((n, c) => n + ((c.codePointAt(0) ?? 0) >= 0x1100 ? 2 : 1), 0)
  const lines = value.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(cells(line) / w)), 0)
  return Math.max(0, lines - rows) + 3
}

// rows a picture takes at a width in cells, a cell being about twice as tall as it is wide
function thumbRows(svg: string, cols: number): number {
  const { W, H } = sizeOf(svg)
  return Math.max(2, Math.round((cols * H) / Math.max(1, W) / 2))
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
    // the list of saved wallpapers is drawn only while no wallpaper is open in the editor, which replaces it
    const entries = home && !edit ? await listEntries($, home) : []
    const current = await $.store.get('current')
    const lastSave = edit ? undefined : ((await $.store.get('lastSave')) as LastSave | undefined)
    const cards = []
    for (const entry of entries) {
      let thumb = thumbs.get(entry.id)
      if (!thumb && home) {
        // the small picture saved with it (saveEdit); one saved before has the picture itself shrunk here
        const pre = `${libDir(home)}/${entry.id}.thumb.svg`
        const made: string = dressed(await $.fs.exists(pre) ? String(await $.fs.read(pre)) : thumbnail(await $.fs.read(`${libDir(home)}/${entry.id}.svg`)), entry.stickers)
        thumb = made
        thumbs.set(entry.id, made)
      }
      const isCurrent = entry.id === current
      cards.push(
        <Box key={entry.id} flexDirection="column" gap={1} width={cardW}>
          {/* in a box of the picture's own height in rows: a picture sized only by its width is drawn taller on the
              desktop than the engine counts, and the end of the list could not be scrolled to with the wheel (12-15) */}
          {thumb && Svg ? <Box key={`thumb-${entry.id}`} width={cardW} height={thumbRows(thumb, cardW)}><Svg source={thumb} alt={entry.name} /></Box> : null}
          {/* after the press: a wallpaper too large to move is made again first (a few seconds), which the press's
              own short budget would cut off half done, leaving its editor open (12-15) */}
          <Button key={`use-${entry.id}`} variant={isCurrent ? 'primary' : undefined} onPress={() => later($, async () => {
            if (home) await useEntry($, home, entry.id)
          })}>{`${isCurrent ? '● ' : ''}${entry.name}${motionOf(entry).length > 0 ? ' · moving' : ''}`}</Button>
          <Box flexDirection="row" gap={1} flexWrap="wrap">
          {entry.effects.length > 0 ? (
            <Button key={`motion-${entry.id}`} variant={entry.motionOff ? undefined : 'primary'} onPress={async () => {
              if (!home) return
              await saveEntry($, home, { ...entry, motionOff: entry.motionOff ? undefined : true })
              // the wallpaper showing changes at once; another one just keeps the setting for when it is used
              if (isCurrent && beforePreview === undefined) await useEntry($, home, entry.id)
              redraw($)
            }}>{entry.motionOff ? 'Motion off' : 'Motion on'}</Button>
          ) : null}
          <Button key={`edit-${entry.id}`} onPress={() => later($, async () => {
            let line: string
            try { line = home ? await editEntry($, home, entry.id) : '' } catch (err) { line = `Failed: ${err instanceof Error ? err.message : String(err)}` }
            await $.store.set('chooseNote', { at: Date.now(), line })
          })}>Edit</Button>
          {confirmDelete === entry.id ? (
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              <Text color="warning">Delete?</Text>
              <Button key={`del-yes-${entry.id}`} onPress={async () => { if (home) await deleteEntry($, home, entry.id); confirmDelete = undefined; redraw($) }}>Delete</Button>
              <Button key={`del-no-${entry.id}`} onPress={() => { confirmDelete = undefined; redraw($) }}>Keep</Button>
            </Box>
          ) : (
            <Button key={`del-${entry.id}`} onPress={() => { confirmDelete = entry.id; redraw($) }}>🗑</Button>
          )}
          </Box>
        </Box>,
      )
    }
    // a problem (a photo that would not load, a wallpaper that cannot be edited) shows for two minutes
    const note = (await $.store.get('chooseNote')) as { at?: number; line?: string } | undefined
    const problem = note?.line && Date.now() - (note.at ?? 0) < 120000 && !/^Photo loaded|^No photo chosen|^Asked Claude/.test(note.line) ? note.line : undefined
    const e2 = edit
    const press = (f: () => void) => () => { if (edit) { const ed = edit; f(); later($, () => reconvert($, ed)) } }
    const opt = (pairs: [string, string][]) => pairs.map(([value, label]) => ({ value, label }))
    // the preview with its stickers, sized in cells to the picture's shape (see CELL_TALL)
    const picked = e2?.stickers?.find(s => s.id === e2.picked)
    const pictureAspect = e2?.result ? e2.result.width / Math.max(1, e2.result.height) : 1.6
    // the preview is the conversation with nothing else open, whatever is open now: the window is measured once,
    // when the editor opens, so it keeps still while this panel is resized
    if (e2 && e2.win === undefined) e2.win = (await windowSize($).catch(() => undefined)) ?? null
    // the window's shape for "This screen": on Windows a PowerShell run (a second or so), so out of the drawing
    if (e2 && e2.screen === undefined) {
      const ed = e2
      ed.screen = ed.win ?? null
      if (!ed.win) later($, async () => { ed.screen = (await screenSize($).catch(() => undefined)) ?? null })
    }
    const part = e2 ? sectionOf(e2) : { x: 0, y: 0, w: 1, h: 1 }
    const viewAspect = (pictureAspect * part.w) / part.h
    // the chat's column, about 770 points wide, in the middle
    const chatW = e2?.win ? Math.min(0.96, 770 / (e2.win.w - LIST_PT)) : 0.56
    const pw = Math.min(half, 64)
    const ph = e2?.result ? Math.max(4, Math.round(pw / viewAspect / CELL_TALL)) : 8
    const previewKey = e2?.preview ? `${e2.rev}|${e2.gblur}|${e2.gop}|${liveUsed}|${JSON.stringify(part)}|${chatW}|${e2.preview.length}|${JSON.stringify(e2.stickers ?? [])}|${(e2.stickers ?? []).map(st => designId(designs.get(st.art.replace(/^\w+:/, '')))).join(',')}` : ''
    if (e2?.preview && previewMemo?.key !== previewKey) previewMemo = { key: previewKey, svg: withGlass(partOf(dressed(e2.preview, e2.stickers), part), e2.gblur, e2.gop, { x: (1 - chatW) / 2, w: chatW }) }
    const previewSvg = e2?.preview ? previewMemo?.svg : undefined
    // a change to the stickers shows in the preview; the background takes it on Save
    const stickerPress = (f: () => void | Promise<void>, refitAfter = false) => () => {
      const ed = edit
      if (ed) later($, async () => { await f(); if (refitAfter) await refit($, ed) })
    }
    const editor = e2 ? (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={2} flexWrap="wrap">
          <Button key="back" onPress={async () => { edit = undefined; await endPreview($); redraw($) }}>← Back</Button>
          {/* the name shows here as soon as it is set, so Set is seen to work (it was kept, but nothing showed, 12-15) */}
          <Text bold>{`${e2.entryId ? 'Edit' : 'New wallpaper'}${e2.name?.trim() ? ` · ${e2.name.trim()}` : ''}`}</Text>
        </Box>
        <Input key="new-name" label="Name" placeholder="e.g. Flowers in the wind" value={e2.name ?? ''} submitLabel="Set" onInput={(v: string) => { e2.name = v }} onSubmit={(v: string) => { e2.name = v; redraw($) }} />
        <Box flexDirection="row" gap={2} flexWrap="wrap">
          <Box flexDirection="column" gap={1}>
            <Text dimColor>Whole photo · drag to choose the part · blue: under the session list</Text>
            {e2.grid && mapWithFrame(e2) && Svg ? (
              <Box position="relative" width={Math.min(e2.grid.cols, half)} height={Math.max(4, Math.round((Math.min(e2.grid.cols, half) * e2.srcH) / Math.max(1, e2.srcW) / 2))}>
                <Box key={`map-${e2.frame.panX.toFixed(3)}-${e2.frame.panY.toFixed(3)}-${e2.frame.zoom}-${e2.frame.aspect}`} width="100%" height="100%">
                  <Svg source={mapWithFrame(e2) ?? ''} alt="The whole photo, with the part you will see" />
                </Box>
                <Box position="absolute" top={0} left={0} width="100%" height="100%">
                  <Client key="drag" module="./drag.ts" props={{ frame: frameBox(e2), room: roomOf(e2), list: listBox(e2) ?? null }} width="100%" height="100%" />
                </Box>
              </Box>
            ) : null}
          </Box>
          <Box flexDirection="column" gap={1}>
            <Text dimColor>{picked ? 'How it will look · click to place the sticker' : 'How it will look'}</Text>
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
          <Client key="s-dim" module="./slider.ts" props={{ name: 'dim', label: 'Darken', min: 0, max: 0.7, value: e2.frame.dim, unit: '%', scale: 100 }} width={sliderW} height={2} />
        </Box>
        <Box flexDirection="row" gap={3} flexWrap="wrap">
          <Client key="s-gblur" module="./slider.ts" props={{ name: 'gblur', label: 'Blur behind the chat', min: 0, max: 24, value: e2.gblur, unit: ' px' }} width={sliderW} height={2} />
          <Client key="s-gop" module="./slider.ts" props={{ name: 'gop', label: 'Shade behind the chat', min: 0, max: 0.9, value: e2.gop, unit: '%', scale: 100 }} width={sliderW} height={2} />
        </Box>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Select key="aspect" label="Aspect ratio" value={String(e2.frame.aspect)} options={opt(aspectChoices(e2))} onSelect={(v: string) => press(() => { e2.frame = { ...e2.frame, aspect: Number(v) } })()} />
          <Button key="center" onPress={press(() => { e2.frame = { ...e2.frame, panX: 0, panY: 0 } })}>Center</Button>
          <Button key="motion" onPress={press(() => { e2.moving = !e2.moving })}>{e2.moving ? 'Motion: on' : 'Motion: off'}</Button>
        </Box>
        <Box flexDirection="column" gap={1}>
          <Text bold>Context stickers</Text>
          <Text dimColor>Live context used · click the preview to place</Text>
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            {Object.entries(STYLES).map(([name, st]) => (
              <Button key={`add-${name}`} onPress={stickerPress(() => addSticker(e2, `context:${name}`), true)}>{st.label}</Button>
            ))}
            {/* a saved photo or design opens a short list: add it here, or delete it everywhere */}
            {[...designs.values()].map(d => (
              <Select key={`design-menu-${d.id}`} value="name" options={[{ value: 'name', label: d.name }, { value: 'add', label: 'Add to this wallpaper' }, { value: 'delete', label: `Delete ${d.name}` }]} onSelect={(v: string) => {
                if (v === 'add') void stickerPress(() => addSticker(e2, `${d.photo ? 'photo' : 'custom'}:${d.id}`), true)()
                else if (v === 'delete') void stickerPress(() => deleteDesign($, e2, d.id), true)()
                else redraw($)
              }} />
            ))}
            {canCutOut() ? <Button key="add-photo" onPress={stickerPress(() => addPhotoSticker($, e2), true)}>{e2.cutting ? 'Cutting out…' : 'Cut out a photo…'}</Button> : null}
          </Box>
          {e2.cutNote ? <Text color="warning">{e2.cutNote}</Text> : null}
          {(e2.stickers ?? []).map(st => (
            <Box key={`st-${st.id}`} flexDirection="row" gap={1} flexWrap="wrap">
              <Button key={`pick-${st.id}`} variant={st.id === e2.picked ? 'primary' : undefined} onPress={stickerPress(() => { e2.picked = st.id === e2.picked ? undefined : st.id })}>{`${st.id === e2.picked ? '● ' : ''}${labelOf(st.art, designs)} · ${Math.round(st.size * 100)}%`}</Button>
              {st.art.startsWith('photo:') ? Object.entries(SHOWS).filter(([how]) => how !== 'look' || !!designs.get(st.art.slice(6))?.look).map(([how, label]) => (
                <Button key={`show-${st.id}-${how}`} variant={(st.show ?? 'fill') === how ? 'primary' : undefined} onPress={stickerPress(() => { st.show = how; e2.picked = st.id; e2.stickerRev = (e2.stickerRev ?? 0) + 1 }, true)}>{label}</Button>
              )) : null}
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
          {picked && Svg && samplesOf(u => artOf(picked.art, u, designs, picked.show)) ? (
            <Box flexDirection="column">
              <Text dimColor>{`${labelOf(picked.art, designs)} · 0–100%`}</Text>
              <Box key={`samples-${picked.id}-${picked.art}-${picked.show ?? ''}`} width={Math.min(half, 64)}><Svg source={samplesOf(u => artOf(picked.art, u, designs, picked.show))!} alt="The selected sticker at 0, 25, 50, 75 and 100% used" /></Box>
            </Box>
          ) : null}
          {/* a photo wallpaper (no motion) has no prompt box: the person asked for it gone (12-16) */}
          {e2.moving ? (
          <Box flexDirection="column" gap={1}>
          <Text bold>Design your own with Claude</Text>
          <Text dimColor>{picked?.art.startsWith('photo:') ? `Reference: ${labelOf(picked.art, designs)}` : 'No reference · select a photo sticker to use one'}</Text>
          {(e2.designChat ?? []).slice(-6).map((l, k) => <Text key={`dchat-${k}`} color={l.who === 'you' ? undefined : 'suggestion'}>{`${l.who === 'you' ? 'You' : 'Claude'}: ${l.text}`}</Text>)}
          {e2.designThinking ? <Text dimColor>Claude is designing…</Text> : null}
          {e2.designDraft && Svg ? (
            <Box flexDirection="column" gap={1}>
              <Text dimColor>Draft · 0–100%</Text>
              <Box key={`draft-${(e2.designChat ?? []).length}`} width={Math.min(half, 64)}><Svg source={draftPreview(e2.designDraft)} alt="The design at 0, 25, 50, 75 and 100% used" /></Box>
              <Box flexDirection="row" gap={2} flexWrap="wrap">
                {picked ? <Button key="apply-design" variant="primary" onPress={stickerPress(() => keepDesign($, e2, true), true)}>{`Apply to ${labelOf(picked.art, designs)}`}</Button> : null}
                <Button key="keep-design" variant={picked ? undefined : 'primary'} onPress={stickerPress(() => keepDesign($, e2), true)}>{picked ? 'Add as a new sticker' : 'Add this sticker'}</Button>
                <Button key="drop-design" onPress={() => { e2.designDraft = undefined; e2.designChat = []; redraw($) }}>Start over</Button>
              </Box>
            </Box>
          ) : null}
          <Box width="100%" flexDirection="column" gap={1}>
            <Input key={`design-in-${(e2.designChat ?? []).length}`} label="Look" rows={4} placeholder="e.g. thin glass bar that fills left to right, red past 80%" value={e2.designInput ?? ''} submitLabel={e2.designThinking ? 'Designing…' : 'Send'} onInput={(v: string) => { e2.designInput = v }} onSubmit={(v: string) => { e2.designInput = v; later($, () => sendDesign($, e2)) }} />
          </Box>
          </Box>
          ) : null}
        </Box>
        {e2.moving ? (
          <Box flexDirection="column" gap={1}>
            <Text bold>Motion</Text>
            {e2.analysis?.length ? <Text dimColor>Claude's reading · fix it, then Update</Text> : <Text dimColor>{e2.analysing ? 'Claude is looking at the photo…' : 'Press "Analyze the photo" first'}</Text>}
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
            {e2.effects?.length ? <Text dimColor>{`Motion: ${e2.effects.map(f => f.kind + (f.strength ? ` (${f.strength})` : '')).join(', ')}`}</Text> : null}
            {e2.effects?.length ? (
              <Box flexDirection="column">
                <Text dimColor>Higher = smoother, more CPU · 30% usual</Text>
                {/* a short label: one that wraps takes the bar's row in the slider's two rows */}
                <Client key="s-mq" module="./slider.ts" props={{ name: 'mq', label: 'Motion quality', min: 0, max: 100, value: e2.quality ?? DEFAULT_QUALITY, unit: '%' }} width={sliderW} height={2} />
              </Box>
            ) : null}
            {(e2.chat ?? []).slice(-8).map((l, k) => <Text key={`chat-${k}`} color={l.who === 'you' ? undefined : 'suggestion'}>{`${l.who === 'you' ? 'You' : 'Claude'}: ${l.text}`}</Text>)}
            {e2.thinking ? <Text dimColor>Claude is thinking…</Text> : null}
            {e2.proposal ? (
              <Box flexDirection="row" gap={2} flexWrap="wrap">
                <Text>{`Suggested: ${e2.proposal.map(f => f.kind + (f.strength ? ` (${f.strength})` : '')).join(', ') || 'no motion'}`}</Text>
                <Button key="use-proposal" variant="primary" onPress={() => { e2.effects = e2.proposal; e2.proposal = undefined; later($, () => previewEdit($, e2)) }}>Try it on the background</Button>
                <Button key="drop-proposal" onPress={() => { e2.proposal = undefined; redraw($) }}>No</Button>
              </Box>
            ) : null}
            {e2.analysis?.length ? (
              <Box width="100%" flexDirection="column">
                {e2.drafting ? <Text dimColor>Writing a suggestion…</Text> : <Text dimColor>Suggestion filled in · edit, then Send</Text>}
                <Input key={`chat-in-${(e2.chat ?? []).length}-${e2.drafting ? 'w' : 'r'}`} rows={4} placeholder="How should it move? e.g. more petals, hair a little stronger" value={e2.draft ?? ''} submitLabel="Send" onInput={(v: string) => { e2.draft = v }} onSubmit={async (v: string) => {
                  const text = v.trim()
                  if (text && !e2.thinking) { e2.draft = ''; await chatSend($, e2, text) }
                }} />
              </Box>
            ) : null}
            <Box flexDirection="row" gap={2} flexWrap="wrap">
              <Button key="analyse" onPress={() => later($, () => analyseEdit($, e2))}>{e2.analysis?.length ? 'Analyze again' : 'Analyze the photo'}</Button>
              {e2.effects?.length ? <Button key="show" onPress={() => later($, () => previewEdit($, e2))}>Show on the background</Button> : null}
            </Box>
          </Box>
        ) : null}
        <Box flexDirection="row" gap={2} flexWrap="wrap">
          <Button key="save" variant="primary" onPress={() => later($, async () => { if (home) await saveEdit($, home) })}>{e2.entryId ? 'Save changes and use' : 'Save and use'}</Button>
          {e2.entryId ? <Button key="save-new" onPress={() => later($, async () => { if (home) await saveEdit($, home, true) })}>Save as a new wallpaper</Button> : null}
          <Button key="cancel" onPress={async () => { edit = undefined; await endPreview($); if (picture) await $.theme.set(lookOf(picture)); redraw($) }}>Cancel</Button>
        </Box>
        {/* room at the end: the engine scrolls the pane by its own count of rows, and the desktop draws text boxes
            and pictures taller than that count, so the last rows (Save, Cancel) could not be scrolled to (12-12);
            the text boxes grow with what is in them, so the room does too (inputSlack) */}
        <Box key="end-room" height={10 + inputSlack(e2.name ?? '', 1, body) + (e2.moving ? inputSlack('', 4, body) : 0) +
          (e2.moving && e2.analysis?.length ? inputSlack(readingOf(e2), Math.min(10, Math.max(4, e2.analysis.length + 1)), body) + inputSlack(e2.draft ?? '', 4, body) : 0)} />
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
        {/* the two ways to start a wallpaper stay above the list, however long it grows (asked 12-16) */}
        <Box flexDirection="row" gap={2} flexWrap="wrap">
          {/* the first choice: motion, or the photo alone drawn as sharp as the app allows */}
          <Button key="new" onPress={() => later($, async () => {
            let line: string
            try { line = await choosePhoto($, undefined, true) } catch (err) { line = `Failed: ${err instanceof Error ? err.message : String(err)}` }
            await $.store.set('chooseNote', { at: Date.now(), line, ms: edit?.ms })
          })}>+ New moving wallpaper</Button>
          <Button key="new-still" onPress={() => later($, async () => {
            let line: string
            try { line = await choosePhoto($, undefined, false) } catch (err) { line = `Failed: ${err instanceof Error ? err.message : String(err)}` }
            await $.store.set('chooseNote', { at: Date.now(), line, ms: edit?.ms })
          })}>+ New photo wallpaper (sharpest, no motion)</Button>
        </Box>
        {/* takes the last save back: the wallpaper that showed before, and the saved one as it was (12-16) */}
        {lastSave ? (
          <Box flexDirection="row" gap={2} flexWrap="wrap">
            <Button key="undo-save" onPress={() => later($, async () => { if (home) await undoLastSave($, home) })}>{`↶ Undo saving ${lastSave.name}`}</Button>
            <Text dimColor>{lastSave.overwrote ? 'Puts back its last version and what showed before' : 'Puts back what showed before; the new one stays in the list'}</Text>
          </Box>
        ) : null}
        {entries.length === 0 ? <Text>No saved wallpapers yet.</Text> : <Box flexDirection="row" flexWrap="wrap" gap={2}>{cards}</Box>}
        <Box flexDirection="row" gap={2} flexWrap="wrap">
          <Button key="close" role="dismiss" onPress={() => $.ui.close({ id: 'wallpapers' })}>Close</Button>
        </Box>
        {/* a little room at the end; the large room tried on 12-15 answered a copy of the plugin uploaded to the
            account that ran beside this one, not this list, and left the wheel going past the last row */}
        <Box key="list-end-room" height={2} />
      </Box>
    )
  }

export const register: Register = on => {
  // the sticker designer is the design chat's own: the conversation's Claude is not offered it
  on('agent.offer', { agent: `desktop-wallpaper:${DESIGNER}` }, () => ({ isOffered: false }))
  on('session.start', async ($, e, next) => {
    await hostInit($)
    await $.agent.register({
      name: DESIGNER,
      description: 'Designs a context sticker from a reference photo for the Wallpapers panel. Used by the panel only.',
      prompt: DESIGN_AGENT,
      tools: ['Read'],
      model: DESIGN_MODEL,
      maxTurns: 4,
      omitClaudeMd: true,
    }).catch(() => undefined)
    await $.tool.register({
      name: TOOL,
      description:
        'Adds motion to the wallpaper now showing (a one-layer picture from the Wallpapers library) and saves it with that wallpaper. ' +
        'Use it when the person asks you in the chat; the usual way is the motion chat in the Wallpapers panel. ' +
        'Regions are fractions of the picture (0-1) from its top-left corner. ' +
        'Kinds: shimmer (light glinting on water), twinkle (stars or small lights), drift (mist or clouds sliding), flicker (a glow that wavers, for lamps or fire), petals (petals or leaves blown across, right to left), gust (wind sweeping over grass or a field, right to left), sway (moves real parts of the picture a little in the wind: flowers, grass, hair, a hem; pick tone light/dark to take only the light or dark colours in the region, and pivot top/bottom for where each part is held), ripple (water lies over the whole picture and sloshes: soft swells glide across and the picture bends under them, without ever resting; it always covers the whole picture, region 0 0 1 1), custom (anything else, drawn by you: svg shapes in the picture\'s units and css animation that plays once within 3.6 s and looks like the still picture at its start and end; no images, href or scripts). ' +
        'Calling it again replaces the earlier effects. Pass an empty list to show the still picture.',
      inputSchema: {
        type: 'object',
        properties: {
          effects: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['shimmer', 'twinkle', 'drift', 'flicker', 'petals', 'gust', 'sway', 'ripple', 'custom'] },
                region: {
                  type: 'object',
                  properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
                  required: ['x', 'y', 'w', 'h'],
                },
                strength: { type: 'string', description: 'subtle (0.6), normal (1), strong (1.6), or any number from 0.02 to 4 for finer steps, e.g. "0.3" for gentler than subtle' },
                color: { type: 'string', description: 'Optional CSS colour of the light, e.g. #ffe7c2' },
                tone: { type: 'string', enum: ['light', 'dark', 'any'], description: 'sway only: which colours in the region move' },
                pivot: { type: 'string', enum: ['top', 'bottom'], description: 'sway only: where each part is held (bottom for flowers, top for hair or a hem)' },
                svg: { type: 'string', description: 'custom only: SVG shapes in the picture\'s units (no images, href, scripts or nested svg); class and id names start with c and the effect\'s number' },
                css: { type: 'string', description: 'custom only: @keyframes and rules; each animation plays once within 3.6 s, fill-mode both, and looks like the still picture at 0% and 100%' },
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
    picture = await pictureFrom($, 'svg')
    await setUnderlay($, await $.store.get('current'), picture).catch(() => undefined)
    // what another session put on the background since, it takes up from here on (publish / takeShown)
    const rev = await $.store.get('shownRev')
    shownRev = typeof rev === 'number' ? rev : 0
    checks?.cancel()
    checks = $.clock.every(CHECK_MS, () => { void takeShown($).catch(() => undefined) })
    await readContext($)
    // a moving picture plays one gust every cycle of its motion quality (motion.ts `cycleMsOf`) and shows its
    // still rest in between (motion.ts says why); drawing it again, marked with the next gust's number, starts
    // the next gust. Each wait is set from the picture showing, so a new quality takes effect at the next gust
    gusts?.cancel()
    let gust = 0
    movingFull = undefined
    const playGust = (): void => {
      if (picture?.includes('data-motion="1"')) movingFull = picture
      else if (!picture?.startsWith('<svg data-rest="1"')) movingFull = undefined
      const cycle = picture ? cycleMsOf(picture) : GUST_MS * 3
      gusts = $.clock.after(cycle, playGust)
      if (!movingFull) return
      const shown = nextGust(movingFull, ++gust)
      movingFull = shown
      picture = shown
      redrawBackdrop($)
      // gusts back to back (the highest quality) never rest
      if (cycle > GUST_MS) {
        $.clock.after(GUST_MS, () => {
          if (picture !== shown) return
          picture = restOf(shown)
          redrawBackdrop($)
        })
      }
    }
    gusts = $.clock.after(picture ? cycleMsOf(picture) : GUST_MS * 3, playGust)
    // the stored picture may carry stickers drawn by an older version or an older figure: draw them again
    await redrawStickers($).catch(() => undefined)
    // a reload starts the module over, so the background is claimed and drawn again
    if (picture) {
      await $.theme.set(lookOf(picture))
      redraw($)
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
    // a designer agent's answer, awaited by the design chat
    if (e.agentId) designerAnswers.get(e.agentId)?.(e.answer)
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
    redraw($)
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
    // a custom drawing the background would refuse goes back to Claude with the reason, to draw again
    const refused = effects.map((fx, k) => fx.kind === 'custom' && customProblem(fx) ? `effect ${k + 1}: ${customProblem(fx)}` : '').filter(Boolean)
    if (refused.length) return { result: `Not applied: ${refused.join('; ')}. Draw it again within the custom rules.` }
    const full = dressed(withMotion(base, effects, entry.quality), entry.stickers)
    const problem = problemWith(full)
    // too large only: useEntry makes the photo again a little simpler so the motion fits
    if (problem && !(full.length > MAX_CHARS && entry.photo)) return { result: problem }
    // motion asked for in the conversation plays, even where it was switched off in the list
    await saveEntry($, home, { ...entry, effects, motionOff: undefined })
    return { result: await useEntry($, home, entry.id) }
  })

  on('ui.message', async ($, e) => {
    if (e.requestId !== 'wallpapers' || !edit) return {}
    const ed = edit
    const d = e.data as { kind?: string; name?: string; value?: number; final?: boolean; drag?: number; ox?: number; oy?: number; fx?: number; fy?: number }
    const clampPan = () => {
      const c = cropOf({ width: ed.srcW, height: ed.srcH, rgba: new Uint8Array(0) }, ed.frame)
      ed.frame = { ...ed.frame, panX: c.panX, panY: c.panY }
    }
    const st = ed.stickers?.find(x => x.id === ed.picked)
    if (d.kind === 'place' && st && typeof d.fx === 'number' && typeof d.fy === 'number') {
      // the preview shows part of the picture; a sticker is kept where that lands on the whole picture
      const part = sectionOf(ed)
      st.x = Math.round((part.x + d.fx * part.w) * 1000) / 1000
      st.y = Math.round((part.y + d.fy * part.h) * 1000) / 1000
      ed.stickerRev = (ed.stickerRev ?? 0) + 1
    } else if (d.kind === 'slider' && typeof d.value === 'number' && (d.name === 'ssize' || d.name === 'stilt')) {
      if (st && d.name === 'ssize') st.size = Math.round(d.value * 1000) / 1000
      if (st && d.name === 'stilt') st.tilt = Math.round(d.value)
      ed.stickerRev = (ed.stickerRev ?? 0) + 1
    } else if (d.kind === 'slider' && typeof d.value === 'number' && d.name === 'mq') {
      ed.quality = Math.round(d.value)
      if (d.final) await previewEdit($, ed, true)
    } else if (d.kind === 'slider' && typeof d.value === 'number') {
      if (d.name === 'zoom') ed.frame = { ...ed.frame, zoom: d.value }
      if (d.name === 'dim') ed.frame = { ...ed.frame, dim: d.value }
      if (d.name === 'gblur') ed.gblur = Math.round(d.value)
      if (d.name === 'gop') ed.gop = Math.round(d.value * 100) / 100
      clampPan()
      if (d.final && (d.name === 'zoom' || d.name === 'dim')) later($, () => reconvert($, ed))
    } else if (d.kind === 'drag' || d.kind === 'point') {
      const c = cropOf({ width: ed.srcW, height: ed.srcH, rgba: new Uint8Array(0) }, ed.frame)
      if (d.kind === 'point' && typeof d.fx === 'number' && typeof d.fy === 'number') {
        // the middle of the part that shows goes where the click was
        const s = sectionOf(ed)
        const sx = d.fx * ed.srcW - (s.x + s.w / 2) * c.sw, sy = d.fy * ed.srcH - (s.y + s.h / 2) * c.sh
        ed.frame = { ...ed.frame, panX: ((ed.srcW - c.sw) / 2 - sx) / c.sw, panY: ((ed.srcH - c.sh) / 2 - sy) / c.sh }
      } else {
        // the offset is the pointer's since the press (drag.ts), so it moves the frame from where that drag began
        const from = dragFrom?.drag === d.drag && dragFrom ? dragFrom : { drag: d.drag, panX: ed.frame.panX, panY: ed.frame.panY }
        dragFrom = from
        ed.frame = { ...ed.frame, panX: from.panX - ((d.ox ?? 0) * ed.srcW) / c.sw, panY: from.panY - ((d.oy ?? 0) * ed.srcH) / c.sh }
        if (d.final) dragFrom = undefined
      }
      clampPan()
      if (d.final) later($, () => reconvert($, ed))
    }
    redraw($)
    return {}
  })

  on('command.run', { command: 'wallpaper' }, async $ => {
    const opened = await $.ui.open({ id: 'wallpapers', title: 'Wallpapers' })
    return { text: opened.isPlaced ? 'Opened your wallpapers.' : `The panel didn't open: ${opened.reason ?? ''}` }
  })

  on('ui.render', { component: 'Pane', requestId: 'wallpapers' }, async ($, e) => {
    if (paneTree && backdropOnlyAt && Date.now() - backdropOnlyAt < 1000) return paneTree
    try {
      paneTree = await drawPane($, e)
      return paneTree
    } catch (err) {
      const { Text } = $.ui.resolve(e)
      return <Text>{`The panel failed: ${err instanceof Error ? err.message : String(err)}`}</Text>
    }
  })

  on('command.run', { command: 'wallpaper-off' }, async $ => {
    picture = undefined
    await $.store.delete('svg')
    await $.store.delete('current')
    await publish($, undefined)
    const cleared = await $.theme.clear()
    redraw($)
    return { text: cleared.isDrawn ? 'Background turned off. Your wallpapers are kept; pick one with /wallpaper.' : cleared.reason }
  })

  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if (e.props.plugin !== $.plugin.name || e.props.scene !== SCENE) return next(e)
    if (e.surface !== 'desktop' && e.surface !== 'mobile') return next(e)
    if (!picture) return next(e)
    const { Box, Svg } = $.ui.resolve(e)
    const layers = layersOf(picture)
    // one layer is drawn as one bare Svg, the only way the app animates a background; a still stacks its layers
    // in a Box
    if (layers.length === 1) return <Svg source={picture} alt="Your wallpaper" isInteractive />
    // A sharp still is up to 16 layers, and the desktop loads each again when it draws the background anew (a
    // message sent, another session opened), so for a moment the picture showed in pieces (12-15). Under them
    // lies the whole picture small, which shows at once and is covered as the layers come in; each layer keeps
    // its key, so one that has not changed need not be loaded again
    const under = underlay && underlay.first === layers[0] ? underlay.svg : undefined
    // every redraw of the panel asks for the background again; the same picture answers with the very drawing
    // it gave before, so a sharp still (some 2,000,000 characters) is not handed over and loaded anew each time
    if (stillTree && stillTree.picture === picture && stillTree.under === under) return stillTree.tree
    const tree = (
      <Box width="100%" height="100%" overflow="hidden">
        {/* layers stack as images; one that animates over them does not play (12-15), so a moving picture is one SVG */}
        {under ? <Svg key="under" source={under} alt="Your wallpaper, small" /> : null}
        {layers.map((source, k) => <Svg key={`layer-${k}-${source.length}`} source={source} alt={k === 0 ? 'Your wallpaper' : 'More of the same picture'} />)}
      </Box>
    )
    stillTree = { picture, under, tree }
    return tree
  })
}
