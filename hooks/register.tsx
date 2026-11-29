import type { Register, ThemeSetArgs, Timer } from 'claude-code'
import { cropOf, type Converted, type Frame } from './convert'

// Your own picture behind the conversation in the Claude desktop app, still or
// moving, kept in a library you pick from in the Wallpapers panel.
//
// /wallpaper opens the panel: its list of saved wallpapers is the home screen;
// "+ New wallpaper" and Edit open the editor there (on macOS: the Mac's file
// dialog picks a photo, sips decodes it, bin/convert-runner.js redraws it as
// runs of colour in macOS's own JavaScript engine). With Motion on, Claude
// reads the photo once (the wallpaper_analysis tool) and a small chat in the
// panel turns that reading into motion, tried on the background before it is
// saved. /wallpaper-edit opens the browser editor instead (any system): its
// saved claude-wallpaper.svg is picked up from Downloads.
//
// The desktop app draws a backdrop from SVG alone, animates it only as one
// bare Svg (so a moving wallpaper is one layer of at most 131,072 characters),
// and redraws the whole picture whenever anything in it changes (so motion
// comes in short gusts; see the timing notes below).

const SCENE = 'wallpaper'
const MAX_TOTAL = 262144 // a whole backdrop, all layers
const FILE_PATTERN = /^claude-wallpaper.*\.svg$/
const WATCH_MS = 1500
const FRESH_MS = 10 * 60 * 1000
const MAX_CHARS = 131072
const TOOL = 'wallpaper_motion'

type Region = { x: number; y: number; w: number; h: number }
type Effect = { kind: string; region: Region; strength?: string; color?: string; tone?: string; pivot?: string }

let picture: string | undefined
let watcher: Timer | undefined
let busy = false

const ASK = (frame: string): string =>
  `[desktop-wallpaper] A wallpaper in the Wallpapers panel has motion on. Look at the picture ${frame} (the framed wallpaper) and call the wallpaper_analysis tool ` +
  'with 3-7 short English sentences a person can check, one per part of the picture that could move or matters for motion ' +
  '(what it is and where, e.g. "Her hair tips fall to the right of her face."), each with its region as fractions of the picture ' +
  '(x, y, w, h from the top-left), its tone (light, dark or any: which colours belong to it) and the motion kinds that would suit it. ' +
  'Do not ask the person anything and do not add motion yourself: they read your analysis and choose the motion with the chat in the Wallpapers panel. ' +
  'After the tool call, say in one short Korean line that the analysis is in the panel.'

// Small seeded random, so the same request draws the same picture.
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const n1 = (v: number): string => String(Math.round(v * 10) / 10)

function sizeOf(svg: string): { W: number; H: number } {
  const m = /viewBox="0 0 (\d+) (\d+)"/.exec(svg)
  return m ? { W: Number(m[1]), H: Number(m[2]) } : { W: 1000, H: 625 }
}

function clampRegion(r: Region): Region {
  const x = Math.max(0, Math.min(1, r.x))
  const y = Math.max(0, Math.min(1, r.y))
  return { x, y, w: Math.max(0.01, Math.min(1 - x, r.w)), h: Math.max(0.01, Math.min(1 - y, r.h)) }
}

const AMOUNT: Record<string, number> = { subtle: 0.6, normal: 1, strong: 1.6 }

// The picture's runs of colour (from its stroke paths), so effects can sit on
// the light that is already there: the lit water, the stars.
type Run = { x: number; y: number; len: number; lum: number }

function runsOf(svg: string): Run[] {
  const runs: Run[] = []
  for (const p of svg.matchAll(/<path stroke="#([0-9a-f]{6})" d="([^"]*)"/g)) {
    const hex = p[1] ?? '000000'
    const lum = (0.2126 * parseInt(hex.slice(0, 2), 16) + 0.7152 * parseInt(hex.slice(2, 4), 16) + 0.0722 * parseInt(hex.slice(4, 6), 16)) / 255
    let x = 0, y = 0
    for (const m of (p[2] ?? '').matchAll(/([Mm])(-?\d+) (-?\d+)h(\d+)/g)) {
      if (m[1] === 'M') { x = Number(m[2]); y = Number(m[3]) } else { x += Number(m[2]); y += Number(m[3]) }
      const len = Number(m[4])
      runs.push({ x, y, len, lum })
      x += len
    }
  }
  return runs
}

function inRegion(r: Run, X: number, Y: number, RW: number, RH: number): boolean {
  return r.y >= Y && r.y <= Y + RH && r.x + r.len >= X && r.x <= X + RW
}

// The brightest part of what lies in the region: runs at or above its top fifth.
function brightRuns(runs: readonly Run[], X: number, Y: number, RW: number, RH: number): Run[] {
  const inside = runs.filter(r => inRegion(r, X, Y, RW, RH))
  if (inside.length === 0) return []
  const lums = inside.map(r => r.lum).sort((a, b) => a - b)
  const cut = Math.max(0.45, lums[Math.floor(lums.length * 0.8)] ?? 0)
  return inside.filter(r => r.lum >= cut)
}

// ---- Timing: gusts and a slow clock, to spare the computer ------------------
// The app redraws the whole picture whenever anything in it changes, so cost
// follows how often something changes, not how big it is (measured in Chrome
// at 2000x1250 retina: still 2%, always moving 43%, one small sway alone 26%,
// the same sway resting 70% of the time 6%). So:
// - wind effects (sway, petals, gust, drift) move together in one gust of
//   GUST seconds every CYCLE seconds and rest in between, stepping FPS times
//   a second while they move;
// - ambient effects (shimmer, twinkle, flicker) change on one shared clock of
//   TICK seconds, so their changes land on the same frames.
const CYCLE = 12
const GUST = 3.6
const FPS = 8
const TICK = 0.3
const G = (GUST / CYCLE) * 100 // the gust's share of the cycle, in %
const pc = (f: number): string => `${n1(f * G)}%`
const steps = (seconds: number, perSecond: number): string => `steps(${Math.max(1, Math.round(seconds * perSecond))})`
const onTick = (sec: number): string => n1(Math.round(sec / TICK) * TICK)
const onFrame = (sec: number): string => n1(Math.round(sec * FPS) / FPS)

// One effect: its CSS and its shapes, in the picture's own pixels.
function effectParts(fx: Effect, k: number, W: number, H: number, runs: readonly Run[]): { css: string; body: string } {
  const r = clampRegion(fx.region)
  const X = r.x * W, Y = r.y * H, RW = r.w * W, RH = r.h * H
  const amt = AMOUNT[fx.strength ?? 'normal'] ?? 1
  const rand = rng(1000 + k * 7919)
  const area = (RW * RH) / 1000
  const id = `e${k}`

  if (fx.kind === 'shimmer') {
    // Short soft dashes of light on the water, most of them on the lit runs
    // already in the picture, in 8 groups that each flicker on their own
    // beat; the whole surface sways a little.
    const color = fx.color ?? '#fff1d6'
    const lit = brightRuns(runs, X, Y, RW, RH)
    const count = Math.min(600, Math.round(area * 5 * amt))
    const groups: string[][] = Array.from({ length: 8 }, () => [])
    for (let i = 0; i < count; i++) {
      let x: number, y: number, len: number
      if (lit.length > 0 && rand() < 0.8) {
        const run = lit[Math.floor(rand() * lit.length)] ?? lit[0]!
        len = Math.min(run.len, 2 + rand() * 7)
        x = run.x + rand() * Math.max(0, run.len - len)
        y = run.y
      } else {
        x = X + rand() * RW
        y = Y + rand() * RH
        len = 1.5 + rand() * 4
      }
      groups[i % 8]!.push(`M${n1(x)} ${n1(y)}h${n1(len)}`)
    }
    // Four equal steps of 2 ticks each, so every change lands on the clock.
    let css = `@keyframes ${id}f{0%,100%{opacity:0}25%{opacity:.9}50%{opacity:.25}75%{opacity:.7}}`
    let body = `<g class="${id}" stroke="${color}" stroke-width="1.2" stroke-linecap="round" fill="none">`
    groups.forEach((g, j) => {
      css += `.${id}g${j}{animation:${id}f ${n1(8 * TICK)}s steps(2) ${onTick(j * TICK)}s infinite}`
      body += `<path class="${id}g${j}" d="${g.join('')}"/>`
    })
    return { css, body: body + '</g>' }
  }

  if (fx.kind === 'twinkle') {
    // Points of light that brighten and fade, in 6 groups.
    // The picture's own stars (short bright runs) pulse; a few new ones join
    // where it has none.
    const color = fx.color ?? '#fff6e0'
    const stars = brightRuns(runs, X, Y, RW, RH).filter(s => s.len <= 3)
    const groups: string[][] = Array.from({ length: 6 }, () => [])
    let i = 0
    for (const s of stars.slice(0, 140)) groups[i++ % 6]!.push(`M${n1(s.x - 0.3)} ${s.y}h${n1(s.len + 0.6)}`)
    const extra = stars.length >= 12 ? Math.round(area * 0.03 * amt) : Math.round(area * 0.12 * amt)
    for (let j = 0; j < Math.min(120, extra); j++) {
      groups[i++ % 6]!.push(`M${n1(X + rand() * RW)} ${n1(Y + rand() * RH)}h${n1(0.8 + rand() * 1.2)}`)
    }
    let css = `@keyframes ${id}t{0%,100%{opacity:.15}50%{opacity:1}}`
    let body = `<g stroke="${color}" stroke-width="1.4" stroke-linecap="round" fill="none">`
    groups.forEach((g, j) => {
      const half = (4 + j) * TICK // each group its own pace, still on the clock
      css += `.${id}g${j}{animation:${id}t ${n1(2 * half)}s steps(${4 + j}) ${onTick(rand() * 2 * half)}s infinite}`
      body += `<path class="${id}g${j}" d="${g.join('')}"/>`
    })
    return { css, body: body + '</g>' }
  }

  if (fx.kind === 'drift') {
    // Faint, soft-edged patches of mist that slide slowly across, kept inside
    // the region.
    const color = fx.color ?? '#e6e1ea'
    // Two cycles: out in one gust, back in the next, resting in between.
    const d = n1(RW * 0.06 * amt)
    const half = G / 2
    let css = `@keyframes ${id}m{0%,${n1(50 + half)}%,100%{transform:translateX(-${d}px)}${n1(half)}%,50%{transform:translateX(${d}px)}}`
    let body = `<defs><clipPath id="${id}c"><rect x="${n1(X)}" y="${n1(Y)}" width="${n1(RW)}" height="${n1(RH)}"/></clipPath>` +
      `<radialGradient id="${id}r"><stop offset="0" stop-color="${color}" stop-opacity="${n1(0.22 * amt)}"/>` +
      `<stop offset=".6" stop-color="${color}" stop-opacity="${n1(0.08 * amt)}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>` +
      `<g clip-path="url(#${id}c)">`
    for (let j = 0; j < 3; j++) {
      css += `.${id}b${j}{animation:${id}m ${2 * CYCLE}s ${steps(GUST, FPS)} ${onFrame(j * 0.25)}s infinite}`
      body += `<ellipse class="${id}b${j}" cx="${n1(X + RW * (0.2 + rand() * 0.6))}" cy="${n1(Y + RH * (0.3 + rand() * 0.4))}" ` +
        `rx="${n1(RW * (0.25 + rand() * 0.15))}" ry="${n1(RH * (0.35 + rand() * 0.2))}" fill="url(#${id}r)"/>`
    }
    return { css, body: body + '</g>' }
  }

  if (fx.kind === 'petals') {
    // Petals carried by the wind across the region, from its right edge to
    // its left, turning as they go and fading in and out at the ends. Five
    // shared paths keep the text small; each petal has its own speed and start.
    const color = fx.color ?? '#f6f3ec'
    const count = Math.min(24, Math.round((8 + area * 0.12) * amt))
    const size = Math.max(1.5, Math.min(W, H) / 130)
    let css = `.${id} ellipse{transform-box:fill-box;transform-origin:center}`
    for (let k = 0; k < 5; k++) {
      const dx = -(RW * (0.6 + rand() * 0.4))
      const dy = RH * (0.1 + rand() * 0.3)
      const lift = -RH * (0.05 + rand() * 0.12)
      const spin = Math.round(360 + rand() * 540) * (k % 2 ? -1 : 1)
      // Carried by the gust, then out of sight until the next one.
      css += `@keyframes ${id}k${k}{0%{transform:translate(0,0) rotate(0deg);opacity:0}${pc(0.08)}{opacity:.95}` +
        `${pc(0.5)}{transform:translate(${n1(dx / 2)}px,${n1(dy / 2 + lift)}px) rotate(${Math.round(spin / 2)}deg)}` +
        `${pc(0.92)}{opacity:.9}${pc(1)},100%{transform:translate(${n1(dx)}px,${n1(dy)}px) rotate(${spin}deg);opacity:0}}`
    }
    let body = `<g class="${id}" fill="${color}" stroke="#b9b2a4" stroke-width="${n1(size * 0.18)}">`
    for (let i = 0; i < count; i++) {
      body += `<ellipse style="animation:${id}k${i % 5} ${CYCLE}s ${steps(GUST / 2, FPS)} ${onFrame(rand() * 0.8)}s infinite" ` +
        `cx="${n1(X + RW * (0.55 + rand() * 0.45))}" cy="${n1(Y + rand() * RH * 0.8)}" rx="${n1(size * (1 + rand() * 0.6))}" ry="${n1(size * 0.5)}"/>`
    }
    return { css, body: body + '</g>' }
  }

  if (fx.kind === 'gust') {
    // A soft bright band sweeping across the region from right to left, as
    // wind leans a field over and catches the light.
    const color = fx.color ?? '#ffffff'
    const band = RW * 0.35
    const css = `@keyframes ${id}g{0%{transform:translateX(${n1(RW)}px)}${pc(1)},100%{transform:translateX(${n1(-band)}px)}}` +
      `.${id}{animation:${id}g ${CYCLE}s ${steps(GUST, FPS)} infinite}`
    const body = `<defs><clipPath id="${id}c"><rect x="${n1(X)}" y="${n1(Y)}" width="${n1(RW)}" height="${n1(RH)}"/></clipPath>` +
      `<linearGradient id="${id}l"><stop offset="0" stop-color="${color}" stop-opacity="0"/><stop offset=".5" stop-color="${color}" stop-opacity="${n1(0.16 * amt)}"/>` +
      `<stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>` +
      `<g clip-path="url(#${id}c)"><rect class="${id}" x="${n1(X)}" y="${n1(Y)}" width="${n1(band)}" height="${n1(RH)}" fill="url(#${id}l)"/></g>`
    return { css, body }
  }

  if (fx.kind === 'flicker') {
    // A warm glow over the region whose brightness wavers unevenly.
    const color = fx.color ?? '#ffcf8a'
    const top = n1(0.22 * amt)
    const css = `@keyframes ${id}k{0%,100%{opacity:.05}16.7%{opacity:${top}}33.3%{opacity:.08}50%{opacity:${n1(0.14 * amt)}}66.7%{opacity:.04}83.3%{opacity:${top}}}` +
      `.${id}{animation:${id}k ${n1(12 * TICK)}s steps(2) infinite}`
    const body = `<defs><radialGradient id="${id}r"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>` +
      `<ellipse class="${id}" cx="${n1(X + RW / 2)}" cy="${n1(Y + RH / 2)}" rx="${n1(RW / 2)}" ry="${n1(RH / 2)}" fill="url(#${id}r)"/>`
    return { css, body }
  }

  return { css: '', body: '' }
}

// The still with the effects laid over it, as one SVG.
// ---- Moving parts of the picture itself (sway) ------------------------------
// The picture's paths, each a colour and its runs, and the text around them.
type ColourRuns = { hex: string; runs: { x: number; y: number; len: number }[] }

function parsePaths(svg: string): { pre: string; paths: ColourRuns[]; post: string } | undefined {
  const re = /<path stroke="#([0-9a-f]{6})" d="([^"]*)"\/>/g
  const paths: ColourRuns[] = []
  let first = -1, last = -1
  for (const p of svg.matchAll(re)) {
    if (first < 0) first = p.index ?? 0
    last = (p.index ?? 0) + p[0].length
    const runs: { x: number; y: number; len: number }[] = []
    let x = 0, y = 0
    for (const m of (p[2] ?? '').matchAll(/([Mm])(-?\d+) (-?\d+)h(\d+)/g)) {
      if (m[1] === 'M') { x = Number(m[2]); y = Number(m[3]) } else { x += Number(m[2]); y += Number(m[3]) }
      const len = Number(m[4])
      runs.push({ x, y, len })
      x += len
    }
    paths.push({ hex: p[1] ?? '000000', runs })
  }
  if (first < 0) return undefined
  return { pre: svg.slice(0, first), paths, post: svg.slice(last) }
}

function encodeRuns(runs: readonly { x: number; y: number; len: number }[]): string {
  let out = '', px: number | undefined, py = 0
  for (const r of runs) {
    const abs = `M${r.x} ${r.y}`
    const rel = px === undefined ? abs : `m${r.x - px} ${r.y - py}`
    out += (rel.length < abs.length ? rel : abs) + `h${r.len}`
    px = r.x + r.len; py = r.y
  }
  return out
}

function lumOf(hex: string): number {
  return (0.2126 * parseInt(hex.slice(0, 2), 16) + 0.7152 * parseInt(hex.slice(2, 4), 16) + 0.0722 * parseInt(hex.slice(4, 6), 16)) / 255
}

// Copies the runs of one sway effect into moving groups: the region in 4
// upright bands, each turning a little about its top or bottom edge, one
// after another from right to left, as wind does. The picture keeps its own
// runs underneath: taking them out opened light gaps inside dark hair (only
// some of its colours move), while a copy only thickens an edge as it swings.
function swayParts(fx: Effect, k: number, W: number, H: number, paths: ColourRuns[], filter: string): { css: string; body: string } {
  const r = clampRegion(fx.region)
  const X = r.x * W, Y = r.y * H, RW = r.w * W, RH = r.h * H
  const amt = AMOUNT[fx.strength ?? 'normal'] ?? 1
  const id = `e${k}`
  const inside = (run: { x: number; y: number; len: number }) => run.y >= Y && run.y <= Y + RH && run.x >= X && run.x + run.len <= X + RW
  const lums = paths.flatMap(p => p.runs.filter(inside).map(() => lumOf(p.hex))).sort((a, b) => a - b)
  if (lums.length === 0) return { css: '', body: '' }
  const light = Math.max(0.45, lums[Math.floor(lums.length * 0.75)] ?? 0)
  const dark = Math.min(0.3, lums[Math.floor(lums.length * 0.3)] ?? 1)
  const wants = (hex: string) => fx.tone === 'light' ? lumOf(hex) >= light : fx.tone === 'dark' ? lumOf(hex) <= dark : true
  const BANDS = 4
  const bands: Map<string, { x: number; y: number; len: number }[]>[] = Array.from({ length: BANDS }, () => new Map())
  // At most 260 runs per effect (every n-th), so copies fit beside the picture.
  const chosen = paths.filter(p => wants(p.hex)).reduce((n, p) => n + p.runs.filter(inside).length, 0)
  const every = Math.max(1, Math.ceil(chosen / 260))
  let seen = 0
  for (const p of paths) {
    if (!wants(p.hex)) continue
    for (const run of p.runs) {
      if (!inside(run)) continue
      if (seen++ % every !== 0) continue
      const b = Math.min(BANDS - 1, Math.floor(((run.x + run.len / 2 - X) / RW) * BANDS))
      const list = bands[b]!.get(p.hex) ?? []
      list.push(run)
      bands[b]!.set(p.hex, list)
    }
  }
  // Lean, not turn: the held edge stays put and the free edge moves about
  // 4 picture pixels (more when strong) to the left, downwind, and back.
  // A turn of 1-2 degrees moved short regions (a flower field) too little to see.
  const sign = fx.pivot === 'top' ? -1 : 1
  const lean = (Math.atan((4 * amt) / Math.max(8, RH)) * 180) / Math.PI
  const origin = fx.pivot === 'top' ? '50% 0%' : '50% 100%'
  // Leans with the gust, swings back a little, then rests until the next one.
  let css = `@keyframes ${id}s{0%,${pc(1)},100%{transform:skewX(0deg)}${pc(0.35)}{transform:skewX(${n1(sign * lean)}deg)}${pc(0.7)}{transform:skewX(${n1(-sign * lean * 0.3)}deg)}}` +
    `.${id}>g{transform-box:fill-box;transform-origin:${origin};animation:${id}s ${CYCLE}s ${steps(GUST * 0.35, FPS)} infinite}`
  let body = `<g class="${id}"${filter} fill="none" stroke-width="1.2" transform="translate(0 .5)">`
  bands.forEach((m, b) => {
    if (m.size === 0) return
    // Right-hand bands lead: the gust comes from the right.
    css += `.${id}>g.b${b}{animation-delay:${onFrame((BANDS - 1 - b) * 0.25)}s}`
    body += `<g class="b${b}">`
    for (const [hex, runs] of m) body += `<path stroke="#${hex}" d="${encodeRuns(runs)}"/>`
    body += '</g>'
  })
  return { css, body: body + '</g>' }
}

// The still with the effects laid over it, as one SVG.
function withMotion(base: string, effects: readonly Effect[]): string {
  const { W, H } = sizeOf(base)
  const runs = runsOf(base)
  let css = ''
  let body = ''
  let picture = base
  const sways = effects.map((fx, k) => ({ fx, k })).filter(e => e.fx.kind === 'sway')
  if (sways.length > 0) {
    const parsed = parsePaths(base)
    if (parsed) {
      const filter = /<filter id="soft"/.test(base) ? ' filter="url(#soft)"' : ''
      for (const { fx, k } of sways) {
        const p = swayParts(fx, k, W, H, parsed.paths, filter)
        css += p.css
        body += p.body
      }
      picture = parsed.pre + parsed.paths.filter(p => p.runs.length > 0).map(p => `<path stroke="#${p.hex}" d="${encodeRuns(p.runs)}"/>`).join('') + parsed.post
    }
  }
  effects.forEach((fx, k) => {
    if (fx.kind === 'sway') return
    const p = effectParts(fx, k, W, H, runs)
    css += p.css
    body += p.body
  })
  css += '@media (prefers-reduced-motion:reduce){*{animation:none!important}}'
  const overlay = `<style>${css}</style><g data-motion="1">${body}</g>`
  const end = picture.lastIndexOf('</svg>')
  return picture.slice(0, end) + overlay + picture.slice(end)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Api = Parameters<Parameters<Register>[0]>[0] extends never ? never : any

// ---- Pictures saved from the browser editor (/wallpaper-edit) ----------------------
type FileEntry = { name: string; kind: string; mtimeMs: number }

// The layers to draw: a layered file wraps its layers as <svg data-layer="N">
// children; a plain SVG is one layer.
function layersOf(svg: string): string[] {
  const nested = svg.match(/<svg data-layer="\d+"[\s\S]*?<\/svg>/g)
  return nested && nested.length > 0 ? nested : [svg]
}

// Why the picture can't be drawn, or undefined when it can: a moving one is one
// Svg of at most 131,072 characters; a still one may be up to two layers.
function problemWith(svg: string): string | undefined {
  if (!svg.startsWith('<svg')) return "This isn't an SVG saved by the editor."
  if (/<image|<foreignObject|<script/i.test(svg)) return "This SVG holds things the app won't draw (embedded pictures or scripts)."
  if (svg.includes('data-motion="1"')) return svg.length > MAX_CHARS ? `Too large to move (${svg.length.toLocaleString('en-US')} of ${MAX_CHARS.toLocaleString('en-US')} characters).` : undefined
  if (svg.length > MAX_TOTAL) return `The picture is too large (${svg.length.toLocaleString('en-US')} characters; the limit is ${MAX_TOTAL.toLocaleString('en-US')}).`
  if (layersOf(svg).some(l => l.length > MAX_CHARS)) return 'One layer of the picture is over 131,072 characters.'
  return undefined
}

// One look at Downloads: a claude-wallpaper*.svg saved since the last one goes
// into the library and on the background, and the downloads are removed.
async function checkDownloads($: Api, home: string): Promise<void> {
  if (busy) return
  busy = true
  try {
    const dir = `${home}/Downloads`
    let files: FileEntry[]
    try {
      files = ((await $.fs.list(dir)) as FileEntry[]).filter(f => f.kind === 'file' && FILE_PATTERN.test(f.name)).sort((a, b) => b.mtimeMs - a.mtimeMs)
    } catch {
      return
    }
    const found = files[0]
    if (!found) return
    const last = await $.store.get('appliedMtime')
    const isNew = typeof last === 'number' ? found.mtimeMs > last : Date.now() - found.mtimeMs < FRESH_MS
    if (!isNew) return
    await $.store.set('appliedMtime', found.mtimeMs)
    const svg = (await $.fs.read(`${dir}/${found.name}`)).trim()
    if (!problemWith(svg)) {
      const count = (await listEntries($, home)).length
      const entry: Entry = { id: String(Date.now()), name: `Wallpaper ${count + 1}`, effects: [] }
      await saveEntry($, home, entry, svg)
      await useEntry($, home, entry.id)
    }
    for (const f of files) await $.process.run(['rm', '-f', `${dir}/${f.name}`])
  } finally {
    busy = false
  }
}

// Files the mod writes while it runs (the current picture, the framed photo,
// the decoded photo) live outside its own folder: a write inside the folder
// reloads the mod, which threw away a half-made wallpaper and blanked the
// background each time one was applied.
function workDir(root: string): string {
  const home = /^(\/Users\/[^/]+|\/home\/[^/]+)/.exec(root)?.[1] ?? root
  return `${home}/.claude/wallpapers/.work`
}

// ---- The in-app editor -------------------------------------------------
// "+ New wallpaper" opens the Mac's own file dialog; sips turns the photo into
// a BMP; bin/convert-runner.js redraws it as the web editor does, run by
// macOS's own JavaScript engine (jsc) as a separate process, because a hook
// may compute for only 10 seconds and the plugin has no canvas.
type Edit = { analysisText?: string; draft?: string; drafting?: boolean; analysing?: boolean; analysis?: Part[]; effects?: Effect[]; chat?: Line[]; proposal?: Effect[]; thinking?: boolean; entryId?: string; name?: string; path: string; srcW: number; srcH: number; frame: Frame; moving: boolean; gblur: number; gop: number; result?: Converted; note?: string; ms?: number; rev: number; preview?: string; overview?: string; grid?: { cols: number; rows: number; colours: string[] } }
let edit: Edit | undefined
const stepLog: string[] = []
function step(line: string): void { stepLog.push(`${new Date().toISOString().slice(11, 23)} ${line}`); if (stepLog.length > 40) stepLog.shift() }
const JSC = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc'

async function reconvert($: Api, e: Edit): Promise<void> {
  const w = workDir($.plugin.root)
  const f = e.frame
  step('jsc start')
  const run = await $.process.run([JSC, `${$.plugin.root}/bin/convert-runner.js`, '--', `${w}/edit.bmp`, `${w}/edit.svg`,
    String(f.aspect), String(f.zoom), String(f.panX), String(f.panY), String(f.dim), e.moving ? '1' : '0'], { timeoutMs: 120000 })
  step(`jsc exit ${run.exitCode} out ${run.stdout.slice(0, 160)} err ${run.stderr.slice(0, 160)}`)
  let info: { ok?: boolean; width?: number; height?: number; colours?: number; layers?: number; chars?: number; panX?: number; panY?: number; srcW?: number; srcH?: number; ms?: number; error?: string } = {}
  try { info = JSON.parse(run.stdout.trim().split('\n').pop() ?? '{}') } catch { info = { error: run.stderr.slice(0, 200) || 'no answer' } }
  e.frame = { ...f, panX: info.panX ?? f.panX, panY: info.panY ?? f.panY }
  if (info.srcW) { e.srcW = info.srcW; e.srcH = info.srcH ?? e.srcH }
  e.ms = info.ms
  if (info.ok) {
    const svg = (await $.fs.read(`${w}/edit.svg`)).trim()
    e.result = { svg, width: info.width ?? 0, height: info.height ?? 0, colours: info.colours ?? 0, layers: info.layers ?? 1, chars: svg.length }
    // A light copy for the panel; a new key makes the surface draw it anew.
    e.preview = thumbnail(svg, 160)
    e.rev += 1
    e.note = undefined
  } else {
    e.result = undefined
    e.note = info.error ?? 'This photo is too detailed to convert. Zoom in or pick another.'
  }
}

// Loads a photo file into the editor, with given settings (editing a saved
// wallpaper) or the defaults (a new one).
async function loadPhoto($: Api, path: string, base: Partial<Edit> = {}): Promise<string> {
  const w = workDir($.plugin.root)
  const bmp = `${w}/edit.bmp`
  const conv = await $.process.run(['sips', '-Z', '1600', '-s', 'format', 'bmp', path, '--out', bmp])
  step(`sips exit ${conv.exitCode}`)
  if (conv.exitCode !== 0) return `Couldn't read that photo: ${conv.stderr.slice(0, 200)}`
  // A copy to keep with the wallpaper, so it can be edited again later.
  await $.process.run(['sips', '-Z', '1600', '-s', 'format', 'jpeg', path, '--out', `${w}/edit-photo.jpg`])
  const ov = await $.process.run([JSC, `${$.plugin.root}/bin/convert-runner.js`, '--', bmp, `${w}/overview.svg`, '1', '1', '0', '0', '0', '0', 'overview'], { timeoutMs: 60000 })
  step(`overview exit ${ov.exitCode} ${ov.stdout.slice(0, 80)}`)
  const overviewSvg = ov.exitCode === 0 ? (await $.fs.read(`${w}/overview.svg`)).trim() : undefined
  const e: Edit = {
    path, srcW: 0, srcH: 0, overview: overviewSvg,
    frame: { aspect: 1.6, zoom: 1, panX: 0, panY: 0, dim: 0.25 }, moving: true, gblur: 8, gop: 0.6, rev: 0,
    ...base,
  }
  await reconvert($, e)
  if (overviewSvg && e.srcW) {
    // Cells are about twice as tall as wide.
    const cols = 44, rows = Math.max(6, Math.round((cols * e.srcH) / e.srcW / 2))
    e.grid = { cols, rows, colours: cellColours(overviewSvg, cols, rows) }
  }
  edit = e
  step(`edit set, result ${e.result ? e.result.chars : 'none'} ${e.note ?? ''}`)
  $.ui.invalidate('ui.render')
  return e.result ? `Photo loaded (${e.ms ?? 0} ms).` : (e.note ?? 'Not converted.')
}

async function choosePhoto($: Api, given?: string): Promise<string> {
  // The in-app editor uses the Mac's own file dialog, sips and JavaScriptCore.
  if (!/^\/Users\//.test($.plugin.root)) return 'The in-app editor needs macOS. Use /wallpaper-edit to make a wallpaper in your browser.'
  step('choose start')
  const pick = given ? { exitCode: 0, stdout: given, stderr: '' } : await $.process.run(['osascript', '-e', 'POSIX path of (choose file of type {"public.image"} with prompt "Choose a photo for the background")'], { timeoutMs: 600000 })
  const path = pick.stdout.trim()
  step(`picked exit ${pick.exitCode} ${path}`)
  if (pick.exitCode !== 0 || !path) return 'No photo chosen.'
  return loadPhoto($, path)
}

// Opens a saved wallpaper in the editor with the photo and settings it was made with.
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

// Saves the editor's picture: over the wallpaper being edited, or as a new one.
async function saveEdit($: Api, home: string, asNew = false): Promise<string> {
  const e = edit
  if (!e?.result) return 'Nothing to save.'
  const svg = e.result.svg.replace(/^<svg /, `<svg data-glass="${e.gblur} ${e.gop}" `)
  const entries = await listEntries($, home)
  const old = !asNew && e.entryId ? entries.find(x => x.id === e.entryId) : undefined
  const id = old?.id ?? String(Date.now())
  const settings: Settings = { frame: e.frame, gblur: e.gblur, gop: e.gop, moving: e.moving }
  // The motion chosen in the editor (or kept from before); a still wallpaper drops it.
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

// ---- Motion chat in the panel ----------------------------------------------------
// Claude (who can see the photo) writes the analysis; the chat in the panel
// runs on a text-only model (the plugin's model call takes no pictures), so it
// works from that analysis: the parts, where they are, which colours.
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

// One turn of the motion chat in the editor.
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

// The reading of the picture as the person sees it in the editor: their
// corrected text when they changed it, else Claude's sentences as lines.
function readingOf(e: Edit): string {
  return e.analysisText ?? (e.analysis ?? []).map(p => `- ${p.text}`).join('\n')
}

// What the chat and the suggestion work from: Claude's parts with their regions,
// and the person's corrections, which win.
function contextOf(e: Edit): string {
  const corrected = e.analysisText !== undefined && e.analysisText.trim() !== (e.analysis ?? []).map(p => `- ${p.text}`).join('\n').trim()
  return `Analysis of the picture (parts with regions):\n${JSON.stringify(e.analysis ?? [])}` +
    (corrected ? `\n\nThe person corrected that reading to this; it wins over the analysis above. Parts they added or moved have no region yet: estimate one from their words and the regions above:\n${e.analysisText}` : '')
}

// A suggested request written from the analysis and put in the chat box, so
// the person can send it as is or change it first.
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

// Shows the editor's picture with its motion on the real background before it
// is saved, so the person can judge the motion and ask for changes. What was
// on the background before comes back on Back or Cancel.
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

// Sends the editor's framed photo (as it is framed now) to Claude for an analysis.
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

// ---- The wallpaper library ------------------------------------------------------
// Every picture saved from the editor is kept in ~/.claude/wallpapers as
// <id>.svg (the still, with its glass setting) and <id>.json (its name and
// the motion Claude added), so the panel can switch between them at once.
// photo: the source photo kept beside it (<id>.photo.jpg), so it can be edited
// again; settings: the frame and glass it was made with.
type Settings = { frame: Frame; gblur: number; gop: number; moving: boolean }
// analysis: Claude's reading of the photo (what each part is and where), which
// the panel shows and its chat works from.
type Part = { text: string; region: Region; tone?: string; ideas?: string[] }
type Entry = { id: string; name: string; effects: Effect[]; photo?: string; settings?: Settings; analysis?: Part[]; analysisText?: string }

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
      // skip a broken entry
    }
  }
  return out
}

async function saveEntry($: Api, home: string, entry: Entry, svg?: string): Promise<void> {
  await $.process.run(['mkdir', '-p', libDir(home)])
  if (svg !== undefined) await $.fs.write(`${libDir(home)}/${entry.id}.svg`, svg)
  await $.fs.write(`${libDir(home)}/${entry.id}.json`, JSON.stringify(entry))
}

// A small picture of a wallpaper for the panel: the runs painted into a grid
// and each cell's most common colour drawn as one rect per row run.
const thumbs = new Map<string, string>()
function thumbnail(svg: string, cols = 64): string {
  const { W: VW, H: VH } = sizeOf(svg)
  const rows = Math.max(1, Math.round((cols * VH) / VW))
  // A picture drawn small and scaled up (transform="scale(k)" around its runs,
  // as the pool picture is) has its runs in smaller units: map them by those.
  const k = Number(/<g transform="scale\(([\d.]+)\)"/.exec(svg.slice(0, svg.indexOf('<path')))?.[1] ?? 1) || 1
  const W = VW / k, H = VH / k
  const ground = /<rect width="\d+" height="\d+" fill="#([0-9a-f]{6})"/.exec(svg)?.[1] ?? '000000'
  const parsed = parsePaths(svg)
  const votes: Map<string, number>[] = Array.from({ length: cols * rows }, () => new Map())
  for (const p of parsed?.paths ?? []) {
    for (const r of p.runs) {
      const cy = Math.min(rows - 1, Math.floor((r.y / H) * rows))
      for (let x = r.x; x < r.x + r.len; x += 2) {
        const cx = Math.min(cols - 1, Math.floor((x / W) * cols))
        const m = votes[cy * cols + cx]!
        m.set(p.hex, (m.get(p.hex) ?? 0) + 2)
      }
    }
  }
  const cellArea = (W / cols) * (H / rows)
  const pick = (i: number): string => {
    let best = ground, n = 0, sum = 0
    for (const [hex, c] of votes[i]!) { sum += c; if (c > n) { n = c; best = hex } }
    return sum < cellArea / 2 ? ground : best
  }
  // One path per colour, runs as relative moves, as the editor writes them:
  // a rect per run made a 192-column preview 300,000 characters.
  const byColour = new Map<string, string[]>()
  const last = new Map<string, { x: number; y: number }>()
  for (let y = 0; y < rows; y++) {
    let x = 0
    while (x < cols) {
      const c = pick(y * cols + x)
      let e = x + 1
      while (e < cols && pick(y * cols + e) === c) e++
      if (c !== ground) {
        const prev = last.get(c)
        const abs = `M${x} ${y}`
        const rel = prev ? `m${x - prev.x} ${y - prev.y}` : abs
        const list = byColour.get(c) ?? []
        list.push((rel.length < abs.length ? rel : abs) + `h${e - x}`)
        byColour.set(c, list)
        last.set(c, { x: e, y })
      }
      x = e
    }
  }
  let body = ''
  for (const [c, parts] of byColour) body += `<path stroke="#${c}" d="${parts.join('')}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols} ${rows}" preserveAspectRatio="xMidYMid slice"><rect width="${cols}" height="${rows}" fill="#${ground}"/><g fill="none" stroke-width="1.1" transform="translate(0 .5)">${body}</g></svg>`
}

// The preview with the app's chat glass drawn in: the middle column (where
// the conversation sits) blurred and shaded as the app will, plus a few bars
// standing in for text, so the blur and shade can be judged in the panel
// without touching the real chat. The app window is about 2000 px wide.
function withGlass(thumb: string, blur: number, shade: number): string {
  const m = /viewBox="0 0 (\d+) (\d+)"/.exec(thumb)
  const cols = Number(m?.[1] ?? 192), rows = Number(m?.[2] ?? 120)
  const inner = thumb.slice(thumb.indexOf('>') + 1, thumb.lastIndexOf('</svg>'))
  const x = cols * 0.22, w = cols * 0.56
  const sd = (blur * cols) / 2000
  const bar = (bx: number, by: number, bw: number, c: string) => `<rect x="${(x + w * bx).toFixed(1)}" y="${(rows * by).toFixed(1)}" width="${(w * bw).toFixed(1)}" height="${(rows * 0.025).toFixed(1)}" rx=".6" fill="${c}"/>`
  return thumb.slice(0, thumb.indexOf('>') + 1) +
    `<defs><clipPath id="gc"><rect x="${x.toFixed(1)}" width="${w.toFixed(1)}" height="${rows}"/></clipPath>` +
    (sd > 0 ? `<filter id="gb" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="${sd.toFixed(2)}"/></filter>` : '') + '</defs>' +
    inner +
    `<g clip-path="url(#gc)">${sd > 0 ? `<g filter="url(#gb)">${inner}</g>` : ''}<rect x="${x.toFixed(1)}" width="${w.toFixed(1)}" height="${rows}" fill="#0f1622" opacity="${shade}"/></g>` +
    bar(0.62, 0.12, 0.3, '#e6ebf3') + bar(0.06, 0.22, 0.86, '#e6ebf3') + bar(0.06, 0.3, 0.7, '#e6ebf3') + bar(0.06, 0.38, 0.78, '#e6ebf3') + bar(0.55, 0.5, 0.37, '#e6ebf3') + bar(0.06, 0.6, 0.62, '#e6ebf3') +
    '</svg>'
}

// The whole-photo map with the frame drawn on it: outside dimmed, the frame outlined.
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

// The whole-photo map as a grid of cell colours, for the drag pad: each cell
// the commonest colour of the picture's runs under it.
function cellColours(svg: string, cols: number, rows: number): string[] {
  const { W, H } = sizeOf(svg)
  const ground = /<rect width="\d+" height="\d+" fill="#([0-9a-f]{6})"/.exec(svg)?.[1] ?? '000000'
  const votes: Map<string, number>[] = Array.from({ length: cols * rows }, () => new Map())
  for (const p of parsePaths(svg)?.paths ?? []) {
    for (const r of p.runs) {
      const cy = Math.min(rows - 1, Math.floor((r.y / H) * rows))
      for (let x = r.x; x < r.x + r.len; x++) {
        const m = votes[cy * cols + Math.min(cols - 1, Math.floor((x / W) * cols))]!
        m.set(p.hex, (m.get(p.hex) ?? 0) + 1)
      }
    }
  }
  const cell = (W / cols) * (H / rows)
  return votes.map(m => {
    let best = ground, n = 0, sum = 0
    for (const [hex, c] of m) { sum += c; if (c > n) { n = c; best = hex } }
    return `#${sum < cell / 2 ? ground : best}`
  })
}

// The frame as fractions of the whole photo, for the drag pad.
function frameBox(e: Edit): { x: number; y: number; w: number; h: number } {
  const c = cropOf({ width: e.srcW, height: e.srcH, rgba: new Uint8Array(0) }, e.frame)
  return { x: c.sx / e.srcW, y: c.sy / e.srcH, w: c.sw / e.srcW, h: c.sh / e.srcH }
}

// Moves a wallpaper's files to the Trash (not deleted outright, so a slip can
// be undone from the Finder).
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

// Draws one library entry: its still with its motion, as the backdrop.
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

// The glass behind the chat, as the editor saved it on the picture
// (data-glass="<blur px> <shade 0-1>"); both 0 turns it off.
function lookOf(svg: string): ThemeSetArgs {
  const m = /^<svg[^>]*\sdata-glass="([\d.]+) ([\d.]+)"/.exec(svg)
  const blur = m ? Math.min(64, Number(m[1])) : 8
  const opacity = m ? Math.min(1, Number(m[2])) : 0.6
  // Always numbers: given false (no glass) the app went back to its own default
  // glass, blurred and dark, which is the opposite of what 0 and 0 mean.
  return { backdrop: { scene: SCENE, glass: { blur, opacity } } }
}

// The wallpapers panel: the editor (when a photo is loaded) and the library.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function drawPane($: Api, e: any): Promise<any> {
  // Sizes follow the pane's width (in cells), so nothing is cut off when the
  // pane is narrow: two columns side by side only when there is room.
  const body = Math.max(24, Number(e.props?.bodyColumns) || 80)
  const wide = body >= 96
  const half = wide ? Math.floor((body - 4) / 2) : body - 2
  const sliderW = Math.max(16, Math.min(48, half))
  const cardW = Math.max(18, Math.min(30, Math.floor((body - 4) / (body >= 70 ? 3 : 2))))
    const ui = $.ui.resolve(e)
    const { Box, Text, Button, Select, Client, Input } = ui
    // Pictures only where the surface draws them (the desktop app, not a terminal).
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
    // Only what needs the person's attention (a photo that would not load, a
    // wallpaper that cannot be edited), for two minutes; nothing on success.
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
    // Two screens: the editor on its own while a wallpaper is open, else the
    // list (home). Back, Cancel and saving all return to the list.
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
    await $.command.register({ name: 'wallpaper-edit', description: 'Make a wallpaper in the browser editor (any system)' })
    await $.command.register({ name: 'wallpaper-off', description: 'Take the wallpaper off' })
    await $.process.run(['mkdir', '-p', workDir($.plugin.root)])
    const stored = await $.store.get('svg')
    picture = typeof stored === 'string' ? stored : undefined
    // Each reload starts the module over: claim the backdrop again and redraw.
    if (picture) {
      await $.theme.set(lookOf(picture))
      $.ui.invalidate('ui.render')
    }
    // Watch Downloads for pictures saved from the browser editor.
    const home = /^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/.exec($.plugin.root)?.[1]
    watcher?.cancel()
    watcher = home ? $.clock.every(WATCH_MS, () => void checkDownloads($, home)) : undefined
    return next(e)
  })

  // Claude's reading of the photo, for the editor's motion chat.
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

  // Motion set by Claude directly on the wallpaper now showing.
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

  on('command.run', { command: 'wallpaper-edit' }, async $ => {
    const editor = `${$.plugin.root}/editor/index.html`
    const windows = /^[A-Za-z]:\\/.test($.plugin.root)
    const argv = windows ? ['cmd', '/c', 'start', '""', editor] : /^\/Users\//.test($.plugin.root) ? ['open', editor] : ['xdg-open', editor]
    try {
      const { exitCode } = await $.process.run(argv)
      if (exitCode === 0) return { text: 'Opened the editor in your browser. Frame your photo and press "Save background"; it joins your wallpapers and goes on the background within a few seconds.' }
    } catch {
      // fall through to the path
    }
    return { text: `Couldn't open the editor. Open this file in your browser: ${editor}` }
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
    // A moving picture (or any one-layer one) is one bare Svg: the only way the
    // app animates a backdrop. A two-layer still stacks its layers in a Box.
    if (layers.length === 1) return <Svg source={picture} alt="Your wallpaper" isInteractive />
    return (
      <Box width="100%" height="100%" overflow="hidden">
        {layers.map((source, k) => <Svg source={source} alt={k === 0 ? 'Your wallpaper' : 'More of the same picture'} />)}
      </Box>
    )
  })
}
