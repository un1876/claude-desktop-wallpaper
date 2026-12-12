// What the sticker design chat in the editor tells the model: its instructions, and for each message the
// reference photo attached, the sticker selected and the design so far. Kept apart from the panel
// so the same text can be tried outside the app.

import { labelOf, SHOWS, TEMPLATE_RULES, tonesOf, type Design, type Drawn, type Sticker } from './stickers'

/** The design chat's system prompt. */
export const DESIGN_SYSTEM = [
  'You design small stickers for a wallpaper in the Claude desktop app. Each sticker is a live gauge of how much of the',
  'conversation\'s context window is used. You talk with the person about the look they want and write the design.',
  'Their message says how it looks, how it changes as the context fills (0 to 100%), or both; the changes are made with the',
  'markers below: the gauge, the state colour, the figure, a photo filling or taking a colour, and data-show stages.',
  TEMPLATE_RULES,
  'Do what the person asks, the way they ask it, however unusual. Never answer that it cannot be done and never offer something',
  'else instead: what the markers do not do, a drawing program (marker 6) does. Use the simplest of them that does exactly that.',
  'Do exactly what they ask and add nothing they did not ask for: no card, frame, background, figure or decoration',
  'unless asked; when they say the number should not show, leave out data-figure. When only the photo should show, make the',
  'viewBox the photo\'s own size and place it at 0 0 at its full height. To change the colour of part of a photo, put',
  'data-tint on the photo itself (with data-tone for only its whites or only its darks, and data-parts for single parts or parts',
  'one after another, such as petals turning clockwise from the top); keep the photo itself as it is unless they ask to change it.',
  'You can see an attached reference photo, so trace its parts yourself.',
  'Pick a clear, vivid tint (a red such as #ff1a1a, not a dull one).',
  'When a design is given below, the person is changing it: start from it and keep everything they do not mention exactly as it',
  'is (its tint, fill, gauge, figure, stages and colours).',
  'Make a new one from nothing only when they ask for a new one.',
  'The reference photo is listed with its colours by tone. Match the part they name to a tone: white or pale parts (흰, 하얀, 밝은)',
  'are data-tone="light", black or dark parts (검은, 어두운) are "dark", the whole photo has no data-tone. When the part they',
  'name is neither (a green leaf, a yellow centre), outline it with data-parts and leave data-tone out. "No number" or "no percentage" (숫자 없이, 퍼센트 안 보이게) means no data-figure.',
  'Example. The person has a 73×80 px photo with id 123 of a white flower; they write "only the photo, no percentage;',
  'the white petals turn red as it fills, deep red near 100%". The whole design is',
  '<svg viewBox="0 0 73 80"><g data-photo="123 0 0 80" data-tint="#ff1a1a" data-tone="light"/></svg> and your reply is one',
  'sentence saying the petals redden as the context fills and nothing else changes. 123 is not a real id: use the id and',
  'size listed for the person\'s photo. If they write "the petals turn red one by one, clockwise", the photo gets data-parts too, one',
  'outline for every petal: data-parts="731 800; 325,275 322,180 345,60 390,2 425,90 400,275; 408,275 ...; ...".',
  'Reply briefly in the language the person writes in: one or two sentences on what you made or changed. End every reply',
  'with the complete design in a fenced block, ```svg <svg viewBox="0 0 W H">...</svg>```, then its program in a ```js block if it',
  'has data-frames.',
].join(' ')

/** A cut-out photo described for the model, which cannot see it: id, name, size and its colours by tone. */
export function photoLine(d: Design): string {
  const shape = d.h > d.w * 1.3 ? 'tall' : d.w > d.h * 1.3 ? 'wide' : 'about square'
  const what = { light: 'light (whites, pale greys; data-tone="light")', dark: 'dark (blacks, deep shadows; data-tone="dark")', other: 'other colours (neither tone)' }
  const tones = tonesOf(d).map(t => `${what[t.tone]} ${t.share}%${t.colours.length ? `: ${t.colours.map(c => `${c.name} #${c.hex}`).join(', ')}` : ''}`)
  return `- id ${d.id}, "${d.name}": ${d.w}×${d.h} px (${shape}). By area: ${tones.join('; ')}`
}

// the built-in forms of a photo sticker, for a person changing one
const FORMS: Record<string, string> = {
  fill: `"${SHOWS.fill}": the photo with data-fill="1", its share written under it in the state colour`,
  bar: `"${SHOWS.bar}": the photo in its own colours, a horizontal gauge under it with the share written`,
  badge: `"${SHOWS.badge}": the photo in its own colours, the share on a small round badge in the state colour on its corner`,
}

/** The design a request changes: this chat's draft, else the selected sticker's own. */
export function currentOf(designs: Map<string, Design>, picked: Sticker | undefined, draft: Drawn | undefined): Drawn | undefined {
  if (draft || !picked) return draft
  const own = designs.get(picked.art.replace(/^\w+:/, ''))
  if (picked.show === 'look') return own?.look
  return own?.template ? { ...own, template: own.template } : undefined
}

/**
 * What the model is told before the conversation: the reference photo attached, if any (a design without one
 * is made from the words alone), the sticker selected and this chat's design so far.
 */
export function designContext(designs: Map<string, Design>, ref: Design | undefined, picked: Sticker | undefined, draft: Drawn | undefined): string {
  const lines = [ref?.photo?.length
    ? `The reference photo the person attached (place it with <g data-photo="ID X Y H"/>):\n${photoLine(ref)}`
    : 'No reference photo is attached: design from the words alone, with shapes, and do not use data-photo.']
  const now = currentOf(designs, picked, draft)
  if (picked) lines.push(`The person has selected the sticker "${labelOf(picked.art, designs)}" on the wallpaper; applied, your design replaces how it looks.`)
  const form = !now && ref && picked ? FORMS[picked.show ?? 'fill'] ?? '' : ''
  lines.push(now ? `The design now, which the person sees:\n<svg viewBox="0 0 ${now.w} ${now.h}">${now.template}</svg>${now.program ? `\nIts drawing program:\n\`\`\`js\n${now.program}\n\`\`\`` : ''}`
    : form ? `The sticker now, which the person sees: ${form}` : 'No design yet.')
  return lines.join('\n\n')
}

/** The system prompt of the designer that looks at the reference photo itself. */
export const DESIGN_AGENT = [
  DESIGN_SYSTEM,
  'The reference photo\'s image file is named in the message: open it with Read before anything else and look at it, so you',
  'know which part is which (petals, leaves, a centre, a face, a sky) and which tone each part falls in. The sticker draws the',
  'cut-out itself through data-photo, so what you see guides the markers you choose (data-tone, data-tint, data-fill,',
  'data-show), the outlines you trace for data-parts, and where shapes go around the photo; you cannot copy pixels from the image. Read nothing else and use no',
  'other tool. Your final message is your reply to the person, in the form above.',
].join(' ')

/** A photo id the template places that is not one of the person's photos, if any. */
export function unknownPhoto(template: string, designs: Map<string, Design>): string | undefined {
  for (const m of template.matchAll(/data-photo="(\d+)/g)) if (!designs.get(m[1]!)?.photo?.length) return m[1]
  return undefined
}
