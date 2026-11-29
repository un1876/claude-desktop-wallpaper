import type { ClientModule } from 'claude-code'

// The drag area over the whole-photo map in the Wallpapers panel, drawn by a Client surface module.
//
// It draws nothing: the map (photo and frame) is an Svg the plugin redraws as the frame moves. Dragging
// inside the frame posts how far the pointer moved, in fractions of the map; a click outside the frame
// posts where, so the frame can be centred there. It sits in a box sized in cells because a Client
// takes its size from its box, and a box sized only by a picture has none.
type Frame = { x: number; y: number; w: number; h: number }
type State = { lastX?: number; lastY?: number; dragging?: boolean }

const Drag: ClientModule<{ frame: Frame }, State> = (p, s) => {
  const { Box } = s.elements
  const cols = Math.max(1, s.columns), rows = Math.max(1, s.rows)
  s.onPointer(ev => {
    const x = (ev.fine?.x ?? ev.x + 0.5) / cols
    const y = (ev.fine?.y ?? ev.y + 0.5) / rows
    if (ev.type === 'down') {
      const f = p.frame
      const inside = x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h
      if (!inside) {
        s.post({ kind: 'point', fx: x, fy: y, final: true })
        return
      }
      s.setState({ lastX: x, lastY: y, dragging: true })
    } else if (ev.type === 'move' && s.state?.dragging) {
      s.post({ kind: 'drag', dfx: x - (s.state.lastX ?? x), dfy: y - (s.state.lastY ?? y), final: false })
      s.setState({ lastX: x, lastY: y, dragging: true })
    } else if ((ev.type === 'up' || ev.type === 'leave') && s.state?.dragging) {
      s.setState({ dragging: false })
      s.post({ kind: 'drag', dfx: 0, dfy: 0, final: true })
    }
  })
  return Box({ width: '100%', height: '100%' })
}

export default Drag
