// The amber dot-matrix look of the LED boards, drawn on a 2D canvas. Shared by the station
// departure boards and the train's destination and run number displays.

export const LED_BLACK = '#0b0c0d'

/** Sets the lit amber ink and its bloom for whatever `draw` writes. */
export function ledInk(c: CanvasRenderingContext2D, draw: () => void) {
  c.fillStyle = '#ffae17'
  c.shadowColor = '#ff8a00'
  c.shadowBlur = 6
  draw()
  c.shadowBlur = 0
}

/** Dark gaps between the diodes. `px` and `py` are the dot pitch in canvas pixels. */
export function ledGrid(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, px = 4, py = px) {
  c.fillStyle = 'rgba(0,0,0,0.35)'
  for (let u = 0; u < w; u += px) c.fillRect(x + u, y, px / 4, h)
  for (let v = 0; v < h; v += py) c.fillRect(x, y + v, w, py / 4)
}
