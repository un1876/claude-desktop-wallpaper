// What the sticker design chat in the editor tells the model: its instructions, and for each message the
// reference photo attached, the sticker selected and the design so far. Kept apart from the panel
// so the same text can be tried outside the app.

import { labelOf, TEMPLATE_RULES, tonesOf, type Design, type Sticker } from './stickers'

/** The design chat's system prompt. */
export const DESIGN_SYSTEM = [
  'You design small stickers for a wallpaper in the Claude desktop app. Each sticker is a live gauge of how much of the',
  'conversation\'s context window is used. You talk with the person about the look they want and write the design.',
  'Their message may come in two parts: "Look:" (how it looks) and "As the context fills:" (how it changes from 0 to 100%,',
  'made with the markers below: the gauge, the state colour, the figure, a photo filling, and data-show stages). Do both.',
  TEMPLATE_RULES,
  'Do exactly what the two parts ask and add nothing they did not ask for: no card, frame, background, figure or decoration',
  'unless asked; when they say the number should not show, leave out data-figure. When only the photo should show, make the',
  'viewBox the photo\'s own size and place it at 0 0 at its full height. To change the colour of part of a photo, put',
  'data-tint (with data-tone for only its whites or only its darks) on the photo itself; never draw shapes over the photo to',
  'fake it. Pick a clear, vivid tint (a red such as #ff1a1a, not a dull one).',
  'The reference photo is listed with its colours by tone. Match the part they name to a tone: white or pale parts (흰, 하얀, 밝은)',
  'are data-tone="light", black or dark parts (검은, 어두운) are "dark", the whole photo has no data-tone. When the part they',
  'name is not among that tone\'s colours (a green leaf or a yellow centre is neither light nor dark), say it cannot be',
  'coloured alone and offer the nearest. "No number" or "no percentage" (숫자 없이, 퍼센트 안 보이게) means no data-figure.',
  'Example. The person has a 73×80 px photo with id 123 of a white flower; they write "Look: only the photo, no percentage.',
  'As the context fills: the white petals turn red, deep red near 100%". The whole design is',
  '<svg viewBox="0 0 73 80"><g data-photo="123 0 0 80" data-tint="#ff1a1a" data-tone="light"/></svg> and your reply is one',
  'sentence saying the petals redden as the context fills and nothing else changes. 123 is not a real id: use the id and',
  'size listed for the person\'s photo.',
  'Reply briefly in the language the person writes in: one or two sentences on what you made or changed. End every reply',
  'with the complete design in a fenced block: ```svg <svg viewBox="0 0 W H">...</svg>```.',
].join(' ')

/** A cut-out photo described for the model, which cannot see it: id, name, size and its colours by tone. */
export function photoLine(d: Design): string {
  const shape = d.h > d.w * 1.3 ? 'tall' : d.w > d.h * 1.3 ? 'wide' : 'about square'
  const what = { light: 'light (whites, pale greys; data-tone="light")', dark: 'dark (blacks, deep shadows; data-tone="dark")', other: 'other colours (neither tone)' }
  const tones = tonesOf(d).map(t => `${what[t.tone]} ${t.share}%${t.colours.length ? `: ${t.colours.map(c => `${c.name} #${c.hex}`).join(', ')}` : ''}`)
  return `- id ${d.id}, "${d.name}": ${d.w}×${d.h} px (${shape}). By area: ${tones.join('; ')}`
}

/**
 * What the model is told before the conversation: the reference photo attached, if any (a design without one
 * is made from the words alone), the sticker selected and this chat's design so far.
 */
export function designContext(designs: Map<string, Design>, ref: Design | undefined, picked: Sticker | undefined, draft: { w: number; h: number; template: string } | undefined): string {
  const lines = [ref?.photo?.length
    ? `The reference photo the person attached (place it with <g data-photo="ID X Y H"/>):\n${photoLine(ref)}`
    : 'No reference photo is attached: design from the words alone, with shapes, and do not use data-photo.']
  if (picked) lines.push(`The person has selected the sticker "${labelOf(picked.art, designs)}" on the wallpaper; applied, your design replaces how it looks.`)
  lines.push(draft ? `The design so far:\n<svg viewBox="0 0 ${draft.w} ${draft.h}">${draft.template}</svg>` : 'No design yet.')
  return lines.join('\n\n')
}

/** The system prompt of the designer that looks at the reference photo itself. */
export const DESIGN_AGENT = [
  DESIGN_SYSTEM,
  'The reference photo\'s image file is named in the message: open it with Read before anything else and look at it, so you',
  'know which part is which (petals, leaves, a centre, a face, a sky) and which tone each part falls in. The sticker draws the',
  'cut-out itself through data-photo, so what you see guides the markers you choose (data-tone, data-tint, data-fill,',
  'data-show) and where shapes go around the photo; you cannot copy pixels from the image. Read nothing else and use no',
  'other tool. Your final message is your reply to the person, in the form above.',
].join(' ')

/** A photo id the template places that is not one of the person's photos, if any. */
export function unknownPhoto(template: string, designs: Map<string, Design>): string | undefined {
  for (const m of template.matchAll(/data-photo="(\d+)/g)) if (!designs.get(m[1]!)?.photo?.length) return m[1]
  return undefined
}
