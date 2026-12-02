import type { ClientModule } from 'claude-code'

// The area over the editor's preview where the chosen sticker is placed, drawn by a Client surface module.
//
// It draws nothing: the preview under it is an Svg the plugin redraws. Pressing puts the sticker's centre
// where the pointer is, and dragging carries it along; each position is posted in fractions of the preview,
// with `final` on the release so the plugin saves it then.
type State = { down?: boolean }

const Place: ClientModule<Record<string, never>, State> = (_p, s) => {
  const { Box } = s.elements
  const cols = Math.max(1, s.columns), rows = Math.max(1, s.rows)
  s.onPointer(ev => {
    const fx = Math.max(0, Math.min(1, (ev.fine?.x ?? ev.x + 0.5) / cols))
    const fy = Math.max(0, Math.min(1, (ev.fine?.y ?? ev.y + 0.5) / rows))
    if (ev.type === 'down') {
      s.setState({ down: true })
      s.post({ kind: 'place', fx, fy, final: false })
    } else if (ev.type === 'move' && s.state?.down) {
      s.post({ kind: 'place', fx, fy, final: false })
    } else if ((ev.type === 'up' || ev.type === 'leave') && s.state?.down) {
      s.setState({ down: false })
      s.post({ kind: 'place', fx, fy, final: true })
    }
  })
  return Box({ width: '100%', height: '100%' })
}

export default Place
