import type { ClientModule } from 'claude-code'

// A slider drawn in the wallpapers panel: drag along the bar (or click on it)
// to set any value between min and max, as the web editor's range inputs do.
// While dragging it posts the value; on release it posts it as final, which
// is when the plugin redraws the picture.
type Props = { name: string; label: string; min: number; max: number; value: number; unit: string; scale?: number }
type State = { value?: number; dragging?: boolean }

const Slider: ClientModule<Props, State> = (p, s) => {
  const { Box, Text } = s.elements
  const value = s.state?.dragging ? (s.state.value ?? p.value) : p.value
  // Drawn with boxes sized in cells, not line characters: on the desktop a
  // character is not one cell wide, and a bar of them ran past the end.
  const width = Math.max(10, (s.columns || 40) - 1)
  const at = Math.round(((value - p.min) / (p.max - p.min)) * (width - 1))
  const shown = Math.round(value * (p.scale ?? 1))

  const toValue = (x: number): number => p.min + Math.max(0, Math.min(1, x / Math.max(1, width - 1))) * (p.max - p.min)
  s.onPointer(ev => {
    const x = ev.fine?.x ?? ev.x + 0.5
    if (ev.type === 'down' || (ev.type === 'move' && ev.button === 'left')) {
      const v = toValue(x)
      s.setState({ value: v, dragging: true })
      s.post({ kind: 'slider', name: p.name, value: v, final: false })
    } else if (ev.type === 'up' && s.state?.dragging) {
      const v = s.state.value ?? value
      s.setState({ value: v, dragging: false })
      s.post({ kind: 'slider', name: p.name, value: v, final: true })
    }
  })

  return Box({
    flexDirection: 'column',
    children: [
      Text({ dimColor: true, children: `${p.label}  ${shown}${p.unit}` }),
      Box({
        flexDirection: 'row',
        width,
        height: 1,
        children: [
          Box({ width: Math.max(0, at), height: 1, backgroundColor: '#4a8cff' }),
          Box({ width: 1, height: 1, backgroundColor: '#ffffff' }),
          Box({ width: Math.max(0, width - 1 - at), height: 1, backgroundColor: '#3a4150' }),
        ],
      }),
    ],
  })
}

export default Slider
