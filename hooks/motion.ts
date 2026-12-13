// Motion for a wallpaper: CSS animation laid over a picture drawn as runs of colour, or over copies of
// parts of it. Everything here works on the picture's text; nothing calls the plugin API.
//
// The app redraws the whole background whenever anything in it changes, so the cost of motion follows how
// often something changes, not how much of the picture moves. Measured in Chrome at 2000 x 1250 retina: a
// still picture 2% CPU, the same picture always moving 43%, moving in gusts 15%. Hence the timing below.

/** An area of the picture, in fractions of its width and height from the top-left corner. */
export type Region = { x: number; y: number; w: number; h: number }

/**
 * One kind of motion over one area.
 *
 * `kind` is one of shimmer, twinkle, drift, flicker, petals, gust, sway, ripple or custom. A custom effect is drawn by
 * Claude for what no kind covers: `svg` (shapes in the picture's units) and `css` (its animation), checked by
 * {@link customProblem}. `strength` is subtle, normal,
 * strong or any number (subtle = 0.6, normal = 1, strong = 1.6), so a motion can always be made gentler or stronger. `color` overrides the light's colour. `tone` (sway only) picks which colours in the area move:
 * light, dark or any. `pivot` (sway only) is the edge each part is held by: bottom for flowers, top for
 * hair or a hem.
 */
export type Effect = { kind: string; region: Region; strength?: string | number; color?: string; tone?: string; pivot?: string; svg?: string; css?: string }

// seeded, so the same effects always draw the same picture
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

/** The picture's viewBox size, in its own units. */
export function sizeOf(svg: string): { W: number; H: number } {
  const m = /viewBox="0 0 (\d+) (\d+)"/.exec(svg)
  return m ? { W: Number(m[1]), H: Number(m[2]) } : { W: 1000, H: 625 }
}

function clampRegion(r: Region): Region {
  const x = Math.max(0, Math.min(1, r.x))
  const y = Math.max(0, Math.min(1, r.y))
  return { x, y, w: Math.max(0.01, Math.min(1 - x, r.w)), h: Math.max(0.01, Math.min(1 - y, r.h)) }
}

const AMOUNT: Record<string, number> = { subtle: 0.6, normal: 1, strong: 1.6 }

// how strong an effect is: a named step or any number, so "gentler" past subtle still makes it gentler (12-14: the
// chat answered "already the weakest" and changed nothing). Kept between 0.02 and 4 so it never vanishes or explodes.
export function amountOf(fx: Effect): number {
  const v = fx.strength ?? 'normal'
  const n = typeof v === 'number' ? v : AMOUNT[v] ?? Number(v)
  return Number.isFinite(n) ? Math.max(0.02, Math.min(4, n)) : 1
}

// the picture's runs, so effects can sit on light that is already there (lit water, stars)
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

// runs in the area's brightest fifth of colours
function brightRuns(runs: readonly Run[], X: number, Y: number, RW: number, RH: number): Run[] {
  const inside = runs.filter(r => inRegion(r, X, Y, RW, RH))
  if (inside.length === 0) return []
  const lums = inside.map(r => r.lum).sort((a, b) => a - b)
  const cut = Math.max(0.45, lums[Math.floor(lums.length * 0.8)] ?? 0)
  return inside.filter(r => r.lum >= cut)
}

// every effect moves for one gust of GUST seconds and then ends; the plugin draws the picture again every
// CYCLE seconds, which starts the next gust. The app keeps redrawing a background while any animation in it
// runs, even one holding still between keyframes (measured at about 120% CPU for a single small glow), so
// the rest between gusts must have no animation running at all. Wind effects step FPS times a second;
// ambient ones (shimmer, twinkle, flicker) change on one shared TICK clock so their changes land on the
// same frames.
//
// How smooth and how often is the wallpaper's motion quality, 0 to 100 (`timingOf`): 30 is the timing these
// pictures always had, 100 moves at 24 frames a second with no rest between gusts, 0 at 4 frames a second
// once every 20 seconds. The higher, the more the app redraws and the more CPU it takes.
const GUST = 3.6
/** The motion quality wallpapers have when none is set: the timing before quality could be chosen. */
export const DEFAULT_QUALITY = 30
/** How long a gust lasts with its staggered starts, in milliseconds; after it the picture can rest. */
export const GUST_MS = (GUST + 1) * 1000
/** How often a gust starts at the default quality, in milliseconds. */
export const CYCLE_MS = 12000

/**
 * The timing for a motion quality.
 *
 * @param quality - 0 to 100; anything else is read as {@link DEFAULT_QUALITY}.
 * @returns Frames a second of wind effects, the ambient clock's tick in seconds, and seconds between gusts.
 */
export function timingOf(quality?: number): { fps: number; tick: number; cycle: number } {
  const q = typeof quality === 'number' && quality >= 0 && quality <= 100 ? quality : DEFAULT_QUALITY
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t
  // 0 to 30 eases down to the lightest; 30 to 100 rises to gusts back to back
  if (q < DEFAULT_QUALITY) {
    const t = 1 - q / DEFAULT_QUALITY
    // the ambient clock stays at 0.3 s: slower beats would outlast the gust and be cut off by the rest
    return { fps: Math.round(mix(8, 4, t)), tick: 0.3, cycle: Math.round(mix(12, 20, t) * 10) / 10 }
  }
  const t = (q - DEFAULT_QUALITY) / (100 - DEFAULT_QUALITY)
  return { fps: Math.round(mix(8, 24, t)), tick: Math.round(mix(0.3, 0.1, t) * 100) / 100, cycle: Math.round(mix(12, GUST + 1, t) * 10) / 10 }
}

/**
 * How often the plugin should draw a moving picture again to start its next gust, in milliseconds.
 *
 * @param svg - A picture from {@link withMotion}, {@link nextGust} or {@link restOf}.
 */
export function cycleMsOf(svg: string): number {
  const m = /^<svg[^>]*?\sdata-cycle="([\d.]+)"/.exec(svg)
  return m ? Math.max(GUST_MS, Number(m[1]) * 1000) : CYCLE_MS
}

// the timing of the picture being made; withMotion sets it before drawing any effect
let FPS = 8
let TICK = 0.3
const pc = (f: number): string => `${n1(f * 100)}%`
// how many times an ambient beat of `period` seconds repeats within one gust
const beats = (period: number): number => Math.max(1, Math.round(GUST / period))
const steps = (seconds: number, perSecond: number): string => `steps(${Math.max(1, Math.round(seconds * perSecond))})`
const onTick = (sec: number): string => n1(Math.round(sec / TICK) * TICK)
const onFrame = (sec: number): string => n1(Math.round(sec * FPS) / FPS)

/** Longest a custom effect's shapes and CSS may be together, in characters. */
export const CUSTOM_MAX = 9000

/**
 * Why a custom effect cannot be drawn, or `undefined` when it can: the background takes pure vector shapes and
 * CSS, with no pictures, links, scripts or event attributes, and the room left for motion is small.
 */
export function customProblem(fx: Effect): string | undefined {
  const text = `${fx.svg ?? ''}\n${fx.css ?? ''}`
  if (!fx.svg?.trim()) return 'it has no shapes'
  if (text.length > CUSTOM_MAX) return `it is ${text.length} characters, past ${CUSTOM_MAX}`
  if (/<\s*(script|image|img|foreignObject|iframe|use|a|feImage|video|audio|svg)\b/i.test(text)) return 'it holds an element the background refuses (script, image, use, a link or a nested svg)'
  if (/href|javascript:|@import|\bon[a-z]+\s*=/i.test(text)) return 'it holds a link, an import or an event attribute'
  if (/url\(\s*(?!['"]?#)/i.test(text)) return 'it points at something outside the picture with url()'
  if (/<\/?style\b|<!--|<!\[CDATA/i.test(text)) return 'its shapes hold a style block or a comment; CSS goes in css'
  return undefined
}

// one effect's CSS and shapes, in the picture's own units
function effectParts(fx: Effect, k: number, W: number, H: number, runs: readonly Run[]): { css: string; body: string } {
  const r = clampRegion(fx.region)
  const X = r.x * W, Y = r.y * H, RW = r.w * W, RH = r.h * H
  const amt = amountOf(fx)
  const rand = rng(1000 + k * 7919)
  const area = (RW * RH) / 1000
  const id = `e${k}`

  if (fx.kind === 'shimmer') {
    // short dashes of light, mostly on the lit runs already there, in 8 groups with their own beat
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
    // four equal steps of 2 ticks each, so every change lands on the shared clock
    let css = `@keyframes ${id}f{0%,100%{opacity:0}25%{opacity:.9}50%{opacity:.25}75%{opacity:.7}}`
    let body = `<g class="${id}" stroke="${color}" stroke-width="1.2" stroke-linecap="round" fill="none">`
    groups.forEach((g, j) => {
      css += `.${id}g${j}{animation:${id}f ${n1(8 * TICK)}s steps(2) ${onTick(j * TICK)}s ${beats(8 * TICK)} both}`
      body += `<path class="${id}g${j}" d="${g.join('')}"/>`
    })
    return { css, body: body + '</g>' }
  }

  if (fx.kind === 'twinkle') {
    // the picture's own small bright spots pulse; a few are added only where it has almost none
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
      css += `.${id}g${j}{animation:${id}t ${n1(2 * half)}s steps(${4 + j}) ${onTick(rand() * half)}s ${beats(2 * half)} both}`
      body += `<path class="${id}g${j}" d="${g.join('')}"/>`
    })
    return { css, body: body + '</g>' }
  }

  if (fx.kind === 'drift') {
    // soft-edged patches of mist, clipped to the area
    const color = fx.color ?? '#e6e1ea'
    // out and back within one gust
    const d = n1(RW * 0.06 * amt)
    let css = `@keyframes ${id}m{0%,100%{transform:translateX(0)}50%{transform:translateX(${d}px)}}`
    let body = `<defs><clipPath id="${id}c"><rect x="${n1(X)}" y="${n1(Y)}" width="${n1(RW)}" height="${n1(RH)}"/></clipPath>` +
      `<radialGradient id="${id}r"><stop offset="0" stop-color="${color}" stop-opacity="${n1(0.22 * amt)}"/>` +
      `<stop offset=".6" stop-color="${color}" stop-opacity="${n1(0.08 * amt)}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>` +
      `<g clip-path="url(#${id}c)">`
    for (let j = 0; j < 3; j++) {
      css += `.${id}b${j}{animation:${id}m ${GUST}s ${steps(GUST, FPS)} ${onFrame(j * 0.25)}s both}`
      body += `<ellipse class="${id}b${j}" cx="${n1(X + RW * (0.2 + rand() * 0.6))}" cy="${n1(Y + RH * (0.3 + rand() * 0.4))}" ` +
        `rx="${n1(RW * (0.25 + rand() * 0.15))}" ry="${n1(RH * (0.35 + rand() * 0.2))}" fill="url(#${id}r)"/>`
    }
    return { css, body: body + '</g>' }
  }

  if (fx.kind === 'petals') {
    // petals cross from the right edge to the left during the gust; five shared keyframe paths keep the
    // text small, and each petal starts at its own frame
    const color = fx.color ?? '#f6f3ec'
    const count = Math.min(24, Math.round((8 + area * 0.12) * amt))
    const size = Math.max(1.5, Math.min(W, H) / 130)
    let css = `.${id} ellipse{transform-box:fill-box;transform-origin:center}`
    for (let k = 0; k < 5; k++) {
      const dx = -(RW * (0.6 + rand() * 0.4))
      const dy = RH * (0.1 + rand() * 0.3)
      const lift = -RH * (0.05 + rand() * 0.12)
      const spin = Math.round(360 + rand() * 540) * (k % 2 ? -1 : 1)
      css += `@keyframes ${id}k${k}{0%{transform:translate(0,0) rotate(0deg);opacity:0}${pc(0.08)}{opacity:.95}` +
        `${pc(0.5)}{transform:translate(${n1(dx / 2)}px,${n1(dy / 2 + lift)}px) rotate(${Math.round(spin / 2)}deg)}` +
        `${pc(0.92)}{opacity:.9}100%{transform:translate(${n1(dx)}px,${n1(dy)}px) rotate(${spin}deg);opacity:0}}`
    }
    let body = `<g class="${id}" fill="${color}" stroke="#b9b2a4" stroke-width="${n1(size * 0.18)}">`
    for (let i = 0; i < count; i++) {
      body += `<ellipse style="animation:${id}k${i % 5} ${GUST}s ${steps(GUST / 2, FPS)} ${onFrame(rand() * 0.8)}s both" ` +
        `cx="${n1(X + RW * (0.55 + rand() * 0.45))}" cy="${n1(Y + rand() * RH * 0.8)}" rx="${n1(size * (1 + rand() * 0.6))}" ry="${n1(size * 0.5)}"/>`
    }
    return { css, body: body + '</g>' }
  }

  if (fx.kind === 'gust') {
    // a soft band of light crosses the area once per gust, right to left
    const color = fx.color ?? '#ffffff'
    const band = RW * 0.35
    const css = `@keyframes ${id}g{0%{transform:translateX(${n1(RW)}px)}100%{transform:translateX(${n1(-band)}px)}}` +
      `.${id}{animation:${id}g ${GUST}s ${steps(GUST, FPS)} both}`
    const body = `<defs><clipPath id="${id}c"><rect x="${n1(X)}" y="${n1(Y)}" width="${n1(RW)}" height="${n1(RH)}"/></clipPath>` +
      `<linearGradient id="${id}l"><stop offset="0" stop-color="${color}" stop-opacity="0"/><stop offset=".5" stop-color="${color}" stop-opacity="${n1(0.16 * amt)}"/>` +
      `<stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>` +
      `<g clip-path="url(#${id}c)"><rect class="${id}" x="${n1(X)}" y="${n1(Y)}" width="${n1(band)}" height="${n1(RH)}" fill="url(#${id}l)"/></g>`
    return { css, body }
  }

  if (fx.kind === 'custom') {
    // what Claude drew for a motion no kind covers; one that would be refused draws nothing
    if (customProblem(fx)) return { css: '', body: '' }
    return { css: fx.css ?? '', body: fx.svg ?? '' }
  }

  if (fx.kind === 'flicker') {
    // a glow whose brightness wavers unevenly on the shared clock
    const color = fx.color ?? '#ffcf8a'
    const top = n1(0.22 * amt)
    const css = `@keyframes ${id}k{0%,100%{opacity:.05}16.7%{opacity:${top}}33.3%{opacity:.08}50%{opacity:${n1(0.14 * amt)}}66.7%{opacity:.04}83.3%{opacity:${top}}}` +
      `.${id}{animation:${id}k ${n1(12 * TICK)}s steps(2) ${beats(12 * TICK)} both}`
    const body = `<defs><radialGradient id="${id}r"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>` +
      `<ellipse class="${id}" cx="${n1(X + RW / 2)}" cy="${n1(Y + RH / 2)}" rx="${n1(RW / 2)}" ry="${n1(RH / 2)}" fill="url(#${id}r)"/>`
    return { css, body }
  }

  return { css: '', body: '' }
}

/** One colour of a picture and its runs, in picture units. */
export type ColourRuns = { hex: string; runs: { x: number; y: number; len: number }[] }

/**
 * Reads a picture's stroke paths.
 *
 * @param svg - A picture made of `<path stroke="#rrggbb" d="M x y h n m dx dy h n ...">` runs.
 * @returns Each colour with its runs (absolute), and the text before the first path and after the last,
 *   or `undefined` when the picture has no such paths.
 */
export function parsePaths(svg: string): { pre: string; paths: ColourRuns[]; post: string } | undefined {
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

// copies the area's chosen runs into 4 upright bands that lean in turn from right to left; the picture
// keeps its own runs underneath, because only some colours move and moving them out would leave gaps
function swayParts(fx: Effect, k: number, W: number, H: number, paths: ColourRuns[], filter: string): { css: string; body: string } {
  const r = clampRegion(fx.region)
  const X = r.x * W, Y = r.y * H, RW = r.w * W, RH = r.h * H
  const amt = amountOf(fx)
  const id = `e${k}`
  const inside = (run: { x: number; y: number; len: number }) => run.y >= Y && run.y <= Y + RH && run.x >= X && run.x + run.len <= X + RW
  const lums = paths.flatMap(p => p.runs.filter(inside).map(() => lumOf(p.hex))).sort((a, b) => a - b)
  if (lums.length === 0) return { css: '', body: '' }
  const light = Math.max(0.45, lums[Math.floor(lums.length * 0.75)] ?? 0)
  const dark = Math.min(0.3, lums[Math.floor(lums.length * 0.3)] ?? 1)
  const wants = (hex: string) => fx.tone === 'light' ? lumOf(hex) >= light : fx.tone === 'dark' ? lumOf(hex) <= dark : true
  const BANDS = 4
  const bands: Map<string, { x: number; y: number; len: number }[]>[] = Array.from({ length: BANDS }, () => new Map())
  // at most 260 runs per effect (every n-th) so the copies fit in the ~13,000 characters left for motion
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
  // a lean (skew) moves the free edge about 4 picture units whatever the area's height; a small turn would
  // barely move a short area such as a flower field
  const sign = fx.pivot === 'top' ? -1 : 1
  const lean = (Math.atan((4 * amt) / Math.max(8, RH)) * 180) / Math.PI
  const origin = fx.pivot === 'top' ? '50% 0%' : '50% 100%'
  let css = `@keyframes ${id}s{0%,100%{transform:skewX(0deg)}${pc(0.35)}{transform:skewX(${n1(sign * lean)}deg)}${pc(0.7)}{transform:skewX(${n1(-sign * lean * 0.3)}deg)}}` +
    `.${id}>g{transform-box:fill-box;transform-origin:${origin};animation:${id}s ${GUST}s ${steps(GUST, FPS)} both}`
  let body = `<g class="${id}"${filter} fill="none" stroke-width="1.2" transform="translate(0 .5)">`
  bands.forEach((m, b) => {
    if (m.size === 0) return
    // right-hand bands lead: the gust comes from the right
    css += `.${id}>g.b${b}{animation-delay:${onFrame((BANDS - 1 - b) * 0.25)}s}`
    body += `<g class="b${b}">`
    for (const [hex, runs] of m) body += `<path stroke="#${hex}" d="${encodeRuns(runs)}"/>`
    body += '</g>'
  })
  return { css, body: body + '</g>' }
}

// water lying over the whole picture, sloshing: after the liquid distortion of Pavel Dobryakov's fluid simulation
// (as in uplp-front and the CodePen the person showed, 12-14), where the picture bends smoothly wherever the
// water is pushed and settles back. SVG has no shader or feedback, so two soft swells of water glide across
// the picture during the gust: a smooth noise field (feTurbulence, one octave, a couple of waves per
// swell) drawn only inside a window that moves (its x and y animated), softened at its edges (feGaussianBlur)
// and laid over a flat middle grey that pushes nothing (feFlood, feMerge); feDisplacementMap pushes the
// picture's own runs by it. The water never rests (12-14, the person: "물결은 쉬지않고 계속 움직여야해"): the
// swells go out and back and the push breathes gently, in a loop as long as a gust, and a picture with ripple has
// no rest between gusts. Unlike the wind effects it moves smoothly rather than in steps: steps read as jerks in
// water. Its look follows Pavel Dobryakov's WebGL Fluid Simulation (MIT) and Ksenia Kondrashova's Liquid
// Distortion Effect, redrawn with SVG filters; none of their code is used (README, Credits). The filter goes on the picture itself, not on a
// copy (a copy fitted the room left for motion only with every n-th run, and the gaps showed as stripes).
const RIPPLE = 'rpl'
function rippleFilter(ripples: readonly { fx: Effect; k: number }[], W: number, H: number): string {
  const fx4 = (v: number): string => String(Math.round(v * 10000) / 10000)
  const KEYS = 12
  const keys = Array.from({ length: KEYS + 1 }, (_, i) => fx4(i / KEYS)).join(';')
  const at = (f: (t: number) => number): string => Array.from({ length: KEYS + 1 }, (_, i) => n1(f(i / KEYS))).join(';')
  // the water never rests: a picture with ripple has gusts back to back (withMotion), drawn again every
  // GUST + 1 seconds, and each loop of the water lasts exactly that long and ends where it began, so drawing
  // the picture again (which starts its animations over) shows no jump
  const LOOP = GUST + 1
  const anim = (attr: string, values: string): string =>
    `<animate attributeName="${attr}" values="${values}" keyTimes="${keys}" dur="${LOOP}s" repeatCount="indefinite"/>`
  // eased so a swell starts and stops gently, as water does
  const ease = (t: number): number => t * t * (3 - 2 * t)
  let fields = '', merge = '<feMergeNode in="z"/>', scale = 0
  for (const { fx, k } of ripples) {
    // the water lies over the whole picture, whatever area the effect names: the person wants the picture seen
    // through water, not one puddle in it (12-14)
    const X = 0, Y = 0, RW = W, RH = H
    // the push at its strongest: a clear bend of what the water passes over, as in the CodePen
    scale = Math.max(scale, 0.09 * W * amountOf(fx))
    const rand = rng(4000 + k * 7919)
    for (let j = 0; j < 2; j++) {
      // a swell's softened edge reaches about two blur widths past its window, and the push reaches half the
      // scale past that; this much is kept between the swells and the picture's edges, past which there is no
      // picture to pull in (it showed as a black dent along the bottom, 12-14)
      const m0 = scale * 0.5
      const roomW = Math.max(8, Math.min(X + RW, W - m0) - Math.max(X, m0))
      const roomH = Math.max(8, Math.min(Y + RH, H - m0) - Math.max(Y, m0))
      const sw = roomW * (0.34 + rand() * 0.1), sh = roomH * (0.36 + rand() * 0.1)
      const soft = Math.min(sw, sh) * 0.14
      const m = m0 + soft * 2
      const xa = Math.max(X, m), xb = Math.max(xa, Math.min(X + RW, W - m) - sw)
      const ya = Math.max(Y, m), yb = Math.max(ya, Math.min(Y + RH, H - m) - sh)
      // the two swells cross the area in opposite directions, one in its upper half and one in its lower half
      const x0 = j === 0 ? xa : xb, x1 = j === 0 ? xb : xa
      const y0 = ya + (yb - ya) * (j === 0 ? 0 : 1), y1 = ya + (yb - ya) * (j === 0 ? 0.45 : 0.55)
      // out and back within the loop, so it ends where it began
      const go = (t: number): number => ease(t < 0.5 ? t * 2 : 2 - t * 2)
      const xs = at(t => x0 + (x1 - x0) * go(t)), ys = at(t => y0 + (y1 - y0) * go(t))
      const pad = soft * 3
      const xps = at(t => x0 + (x1 - x0) * go(t) - pad), yps = at(t => y0 + (y1 - y0) * go(t) - pad)
      fields += `<feTurbulence type="fractalNoise" baseFrequency="${fx4(1.6 / sw)} ${fx4(1.6 / sh)}" numOctaves="1" seed="${11 + k * 2 + j}" ` +
        `x="${n1(x0)}" y="${n1(y0)}" width="${n1(sw)}" height="${n1(sh)}" result="t${k}${j}">${anim('x', xs)}${anim('y', ys)}</feTurbulence>` +
        `<feGaussianBlur in="t${k}${j}" stdDeviation="${n1(soft)}" x="${n1(x0 - pad)}" y="${n1(y0 - pad)}" width="${n1(sw + 2 * pad)}" height="${n1(sh + 2 * pad)}" result="s${k}${j}">` +
        `${anim('x', xps)}${anim('y', yps)}</feGaussianBlur>`
      merge += `<feMergeNode in="s${k}${j}"/>`
    }
  }
  return `<filter id="${RIPPLE}" filterUnits="userSpaceOnUse" x="0" y="-1" width="${W}" height="${H + 2}" color-interpolation-filters="sRGB">` +
    `<feFlood flood-color="#808080" result="z"/>${fields}<feMerge result="m">${merge}</feMerge>` +
    `<feDisplacementMap in="SourceGraphic" in2="m" scale="0" xChannelSelector="R" yChannelSelector="G" result="d">${anim('scale', at(t => scale * (0.85 + 0.15 * Math.cos(2 * Math.PI * t))))}</feDisplacementMap>` +
    // the picture itself under the pushed one, so a push that reaches past the picture's edge shows the picture
    // there instead of the empty space beyond it
    `<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="d"/></feMerge></filter>`
}

/**
 * Marks a moving picture with the next gust's number, so that drawing it again starts every animation in it
 * over. The app keeps a picture it has drawn while its text is the same.
 *
 * @param svg - A picture from {@link withMotion}.
 * @param n - The gust's number; only its parity matters.
 */
export function nextGust(svg: string, n: number): string {
  const mark = ` data-gust="${n % 2}"`
  return /^<svg data-gust="\d"/.test(svg) ? svg.replace(/^<svg data-gust="\d"/, '<svg' + mark) : svg.replace(/^<svg/, '<svg' + mark)
}

// every effect looks the same at the start and the end of its gust, so the rest between gusts can be drawn
// as a still picture: the app redraws a background all the time while its SVG holds any animation, even
// one that has ended or is paused (measured at about 110% CPU against 42% for the still picture)

/**
 * The look of a moving picture between gusts, as a still picture with no animation in it.
 *
 * Shapes that are hidden or match the picture at the end of a gust are left out; mist (`drift`) stays,
 * because it shows while it rests.
 *
 * @param svg - A picture from {@link withMotion} or {@link nextGust}.
 */
export function restOf(svg: string): string {
  const start = svg.indexOf('<g data-motion="1">')
  const style = svg.lastIndexOf('<style>', start)
  if (start < 0 || style < 0) return svg
  const end = svg.lastIndexOf('</svg>')
  const overlay = svg.slice(start + '<g data-motion="1">'.length, svg.lastIndexOf('</g>', end))
  const kept = overlay.split('<!--/fx-->').filter(part => part.startsWith('<g data-fx="drift">')).join('')
  // a ripple's filter goes with the motion: the picture drawn without it is the picture at rest
  const still = svg.slice(0, style).replace(` filter="url(#${RIPPLE})"`, '')
  return still.replace(/^<svg/, '<svg data-rest="1"') + `<g>${kept}</g>` + svg.slice(end)
}

/**
 * Lays motion over a picture.
 *
 * Sway copies parts of the picture into moving groups; the other kinds draw new shapes over it. All CSS
 * goes in one `<style>`, and the motion stops when the system asks for reduced motion.
 *
 * @param base - A one-layer picture made of runs of colour.
 * @param effects - The motion to add.
 * @param quality - How smooth and how often, 0 to 100 (see {@link timingOf}); the default when absent.
 * @returns One SVG holding the picture and its motion. It can exceed `MAX_CHARS`; check it before drawing.
 */
export function withMotion(base: string, effects: readonly Effect[], quality?: number): string {
  const timing = timingOf(quality)
  FPS = timing.fps
  TICK = timing.tick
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
        body += `<g data-fx="sway">${p.body}</g><!--/fx-->`
      }
      picture = parsed.pre + parsed.paths.filter(p => p.runs.length > 0).map(p => `<path stroke="#${p.hex}" d="${encodeRuns(p.runs)}"/>`).join('') + parsed.post
    }
  }
  const ripples = effects.map((fx, k) => ({ fx, k })).filter(e => e.fx.kind === 'ripple')
  // the group that holds the picture's runs (convert.wasm.ts writes it; older pictures used other widths)
  const STROKES = /<g fill="none" stroke-width="[\d.]+" transform="translate\(0 \.5\)">/
  if (ripples.length > 0 && STROKES.test(picture)) {
    picture = picture.replace(STROKES, g => g.replace('<g ', `<g filter="url(#${RIPPLE})" `))
    body += `<g data-fx="ripple"><defs>${rippleFilter(ripples, W, H)}</defs></g><!--/fx-->`
  }
  effects.forEach((fx, k) => {
    if (fx.kind === 'sway' || fx.kind === 'ripple') return
    const p = effectParts(fx, k, W, H, runs)
    css += p.css
    // each effect is marked so restOf can keep the ones that show between gusts
    body += `<g data-fx="${fx.kind}">${p.body}</g><!--/fx-->`
  })
  css += '@media (prefers-reduced-motion:reduce){*{animation:none!important}}'
  const overlay = `<style>${css}</style><g data-motion="1">${body}</g>`
  const end = picture.lastIndexOf('</svg>')
  const out = picture.slice(0, end) + overlay + picture.slice(end)
  // a timing other than the default is written on the picture, for the plugin's gust clock
  // with ripple the water never rests, so gusts follow each other (a cycle as long as a gust: no rest picture)
  const cycle = ripples.length > 0 ? GUST + 1 : timing.cycle
  return cycle === CYCLE_MS / 1000 ? out : out.replace(/^<svg/, `<svg data-cycle="${cycle}"`)
}
