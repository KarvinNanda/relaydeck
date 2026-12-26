// The few shapes every office drawing is made of. Drawings use their own
// units: the origin is the floor under a person or a piece of furniture, y
// grows downwards, and a person is about 110 units tall.

export type Point = readonly [x: number, y: number]
export type Fill = string | CanvasGradient

export interface Pen {
  c: CanvasRenderingContext2D
  oval(x: number, y: number, rx: number, ry: number, fill: Fill, turn?: number): void
  box(x: number, y: number, w: number, h: number, r: number, fill: Fill): void
  line(points: readonly Point[], color: string, width: number): void
  // Runs draw with the context saved before and restored after.
  group(draw: () => void): void
}

export function createPen(c: CanvasRenderingContext2D): Pen {
  return {
    c,
    oval(x, y, rx, ry, fill, turn = 0) {
      c.fillStyle = fill
      c.beginPath()
      c.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2)
      c.fill()
    },
    box(x, y, w, h, r, fill) {
      c.fillStyle = fill
      c.beginPath()
      c.roundRect(x, y, w, h, r)
      c.fill()
    },
    line(points, color, width) {
      c.strokeStyle = color
      c.lineWidth = width
      c.lineCap = 'round'
      c.lineJoin = 'round'
      c.beginPath()
      points.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)))
      c.stroke()
    },
    group(draw) {
      c.save()
      draw()
      c.restore()
    },
  }
}

// shade makes a #rrggbb colour darker (k < 1) or lighter (k > 1).
export function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16)
  const part = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)))
  return `rgb(${part(n >> 16)},${part((n >> 8) & 255)},${part(n & 255)})`
}
