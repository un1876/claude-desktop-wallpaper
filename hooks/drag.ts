import type { ClientModule } from 'claude-code'

// The drag area over the whole-photo map in the Wallpapers panel, drawn by a Client surface module.
//
// While a drag is under way it draws the frame where the pointer has taken it, here on the drawing thread, and
// tells the plugin only when the pointer is let go: the plugin redrew the whole panel for each step of a drag,
// which the engine runs slowly, so the frame lagged the pointer (12-12). Otherwise it draws nothing, the map
// (photo and frame) being an Svg the plugin draws. The post on release carries how far the pointer moved since
// the press, in fractions of the map, with a number for each drag. A click outside the frame posts where, so
// the frame can be centred there. It sits in a box sized in cells because a Client takes its size from its
// box, and a box sized only by a picture has none.
type Frame = { x: number; y: number; w: number; h: number }
// how far the frame can move, in fractions of the map: left/up (negative) and right/down
type Room = { x0: number; x1: number; y0: number; y1: number }
type State = { startX?: number; startY?: number; ox?: number; oy?: number; drag?: number; dragging?: boolean; from?: string }

const Drag: ClientModule<{ frame: Frame; room?: Room; list?: Frame | null }, State> = (p, s) => {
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
      s.setState({ startX: x, startY: y, ox: 0, oy: 0, from: undefined, drag: (s.state?.drag ?? 0) + 1, dragging: true })
    } else if (ev.type === 'move' && s.state?.dragging) {
      const st = s.state
      // the frame goes only as far as the plugin will move it (at zoom 1 hardly at all)
      const f = p.frame, r = p.room ?? { x0: -f.x, x1: 1 - f.x - f.w, y0: -f.y, y1: 1 - f.y - f.h }
      const ox = Math.max(Math.min(0, r.x0), Math.min(Math.max(0, r.x1), x - (st.startX ?? x)))
      const oy = Math.max(Math.min(0, r.y0), Math.min(Math.max(0, r.y1), y - (st.startY ?? y)))
      s.setState({ ...st, ox, oy })
    } else if ((ev.type === 'up' || ev.type === 'leave') && s.state?.dragging) {
      const st = s.state
      // the frame stays where it was let go until the plugin's next drawing moves its own there
      s.setState({ ...st, dragging: false, from: JSON.stringify(p.frame) })
      s.post({ kind: 'drag', drag: st.drag ?? 0, ox: st.ox ?? 0, oy: st.oy ?? 0, final: true })
    }
  })
  const st = s.state
  if (!st || !(st.dragging || st.from === JSON.stringify(p.frame))) return Box({ width: '100%', height: '100%' })
  const f = p.frame
  const pct = (v: number) => `${Math.max(0, Math.min(100, v * 100)).toFixed(2)}%`
  const l = p.list
  // the strip under the session list moves with the frame (blue, as on the plugin's map)
  const strip = l && l.w > 0 ? [Box({ position: 'absolute', left: (l.x + (st.ox ?? 0)) * cols, top: (l.y + (st.oy ?? 0)) * rows, width: pct(l.w), height: pct(l.h), borderStyle: 'single', borderColor: '#4a8cff' })] : []
  return Box({
    width: '100%', height: '100%', position: 'relative',
    children: [...strip, Box({ position: 'absolute', left: (f.x + (st.ox ?? 0)) * cols, top: (f.y + (st.oy ?? 0)) * rows, width: pct(f.w), height: pct(f.h), borderStyle: 'single', borderColor: '#ffffff' })],
  })
}

export default Drag
