// A canvas context for tests. A real canvas silently ignores an undefined
// colour or a NaN, so a broken drawing just looks a bit wrong. This one throws.

// 6 digits only where shade() reads them; rgb(), rgba() and hsl() elsewhere.
const COLOR = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|rgba?\([\d.,\s]+\)|hsl\(\d+(\.\d+)? \d+% \d+%\))$/

export interface StrictContext extends CanvasRenderingContext2D {
  readonly calls: number
  readonly depth: number // open save() calls
}

function badNumber(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'number' && !Number.isFinite(v))
}

export function strictContext(): StrictContext {
  let calls = 0
  let depth = 0
  const gradient = { addColorStop: (at: number, c: string) => check('addColorStop', [at], c) }
  function check(name: string, args: unknown[], color?: unknown): void {
    calls++
    args.forEach((a, i) => {
      if (Array.isArray(a) ? a.some(badNumber) : badNumber(a)) throw new Error(`${name}: argument ${i} is ${String(a)}`)
    })
    if (color !== undefined && color !== gradient && (typeof color !== 'string' || !COLOR.test(color))) {
      throw new Error(`${name}: ${String(color)} is not a colour`)
    }
  }
  const values: Record<string, unknown> = {}
  return new Proxy({} as StrictContext, {
    get(_t, name: string) {
      if (name === 'calls') return calls
      if (name === 'depth') return depth
      if (name in values) return values[name]
      return (...args: unknown[]) => {
        check(name, args)
        if (name === 'save') depth++
        if (name === 'restore' && --depth < 0) throw new Error('restore without save')
        if (name === 'ellipse' && ((args[2] as number) < 0 || (args[3] as number) < 0)) throw new Error('ellipse: negative radius')
        if (name === 'arc' && (args[2] as number) < 0) throw new Error('arc: negative radius')
        return name.startsWith('create') ? gradient : undefined
      }
    },
    set(_t, name: string, v: unknown) {
      if (name === 'fillStyle' || name === 'strokeStyle') check(name, [], v ?? 'undefined')
      else check(name, [v])
      if (name === 'globalAlpha' && ((v as number) < 0 || (v as number) > 1)) throw new Error(`globalAlpha: ${String(v)}`)
      values[name] = v
      return true
    },
  })
}
