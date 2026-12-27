// What a person looks like. The first 20 looks are made by hand; later
// numbers mix them, so two folders rarely look alike.

export type Hair =
  | 'short' | 'bob' | 'afro' | 'side' | 'cap' | 'hijab' | 'mohawk' | 'pigtails' | 'beanie' | 'neat'
  | 'bun' | 'long' | 'topknot' | 'bald' | 'braids' | 'spiky' | 'bucket' | 'wavy' | 'buzz' | 'beret'

export type Outfit =
  | 'hoodie' | 'turtle' | 'overall' | 'jacket' | 'jersey' | 'dress' | 'tank' | 'puffer' | 'flannel' | 'blazer'
  | 'hawaii' | 'lab' | 'kimono' | 'vest' | 'stripes' | 'batik' | 'apron'

export type Extra =
  | 'phones' | 'glasses' | 'earring' | 'beard' | 'shades' | 'stubble' | 'freckles' | 'mustache'
  | 'square' | 'round' | 'goatee' | 'longbeard'

export interface Look {
  skin: string
  hair: Hair
  hairColor: string
  outfit: Outfit
  top: string
  pants: string
  w: number // body width, 1 is average
  h: number // body height
  extras: readonly Extra[]
  hat: string
  scarf: string
}

const SKIN = ['#f3c9a5', '#e3ac82', '#c98f64', '#a06a45', '#7d4f34', '#f7d8bd']
const HAT = '#30415f'
const SCARF = '#8fc0dc'

type Preset = [
  skin: number, hair: Hair, hairColor: string, outfit: Outfit, top: string, pants: string,
  w: number, h: number, extras: Extra[], cloth?: string,
]

const PRESETS: Preset[] = [
  [0, 'short', '#2a1c18', 'hoodie', '#4a86e0', '#2b3247', 1, 1, ['phones']],
  [1, 'bob', '#7a4326', 'turtle', '#f1e6cf', '#8a5a4a', 0.95, 0.94, ['glasses']],
  [3, 'afro', '#17151b', 'overall', '#f2c14e', '#4d6a8c', 1, 1.02, ['earring']],
  [2, 'side', '#17151b', 'jacket', '#2e3240', '#3a3f55', 1.1, 1.06, ['beard', 'shades']],
  [1, 'cap', '#2a1c18', 'jersey', '#e6b144', '#2b3247', 1.06, 1, ['stubble'], '#2f6fb5'],
  [5, 'hijab', '#5b3524', 'dress', '#c79be0', '#5b4a78', 0.96, 0.95, [], '#8fc0dc'],
  [2, 'mohawk', '#34d0c0', 'tank', '#1f2432', '#4a4f66', 1.04, 1.05, ['earring']],
  [0, 'pigtails', '#ff8fb8', 'puffer', '#ff7f6a', '#3a3350', 0.94, 0.9, ['freckles']],
  [1, 'beanie', '#5b3524', 'flannel', '#b8453f', '#2b3247', 1.12, 1.03, ['mustache'], '#3f7f5c'],
  [5, 'neat', '#17151b', 'blazer', '#30415f', '#26304a', 0.98, 1.07, ['square']],
  [4, 'bun', '#17151b', 'hawaii', '#f0703f', '#e6d9bd', 1.02, 0.97, ['glasses']],
  [0, 'long', '#6b46b8', 'lab', '#f4f6fb', '#3a3350', 0.94, 1.02, ['round']],
  [1, 'topknot', '#17151b', 'kimono', '#3c4f86', '#2b3247', 1.02, 1, ['goatee']],
  [0, 'bald', '#d9d6cf', 'vest', '#4f7f5b', '#5a4a42', 1.12, 0.95, ['longbeard', 'round']],
  [3, 'braids', '#17151b', 'stripes', '#d6455d', '#4d6a8c', 0.94, 0.96, ['freckles']],
  [5, 'spiky', '#e8b23a', 'jacket', '#7a3fa8', '#2b3247', 0.96, 1.04, ['phones']],
  [2, 'bucket', '#2a1c18', 'batik', '#7b4a2a', '#2b3247', 1.04, 0.98, ['mustache'], '#e8d8b0'],
  [1, 'wavy', '#c04a2a', 'dress', '#2fa37c', '#f3c9a5', 0.95, 1, ['freckles', 'earring']],
  [4, 'buzz', '#17151b', 'apron', '#e9e3d6', '#38404f', 1.14, 1.05, ['beard']],
  [0, 'beret', '#3b2a1c', 'stripes', '#2f4f9e', '#1f2432', 0.97, 0.99, ['goatee'], '#c9403a'],
]

// Tops for the mixed looks.
const TOPS = ['#4a86e0', '#e07a4f', '#34aaa0', '#c76a86', '#86ad55', '#5b70d2', '#e6b144']

export const HAND_MADE = PRESETS.length

export function lookOf(n: number): Look {
  const turn = Math.floor(n / PRESETS.length)
  const [skin, hair, hairColor, outfit, top, pants, w, h, extras, cloth] = PRESETS[n % PRESETS.length]
  if (turn === 0) {
    return {
      skin: SKIN[skin], hair, hairColor, outfit, top, pants, w, h, extras,
      hat: cloth ?? HAT, scarf: cloth ?? SCARF,
    }
  }
  // The hair and body of one preset with the clothes of another.
  const other = PRESETS[(n * 7 + turn * 3) % PRESETS.length]
  return {
    skin: SKIN[(skin + turn * 2) % SKIN.length],
    hair,
    hairColor: other[2],
    outfit: other[3],
    top: TOPS[(n + turn) % TOPS.length],
    pants,
    w,
    h,
    extras: other[8],
    hat: cloth ?? HAT,
    scarf: TOPS[(n * 3) % TOPS.length],
  }
}

// dressed gives a person clothes in the colour of the workspace. The kind of
// clothes, the hair and the body stay, so a person can still be recognised.
// Three close shades only: how light a colour is also tells workspaces apart.
export function dressed(l: Look, color: string, n: number): Look {
  const top = tone(color, [1, 0.92, 1.05][n % 3])
  return {
    ...l,
    top,
    pants: l.outfit === 'overall' ? top : tone(color, 0.42), // the bib of an overall hides the top
    hat: tone(color, 0.62),
    scarf: tone(color, 1.2),
  }
}

// tone darkens a colour (k under 1) or mixes white into it (k over 1).
function tone(hex: string, k: number): string {
  const part = (i: number): string => {
    const v = parseInt(hex.slice(i, i + 2), 16)
    const x = k <= 1 ? v * k : v + (255 - v) * (k - 1) * 2
    return Math.round(x).toString(16).padStart(2, '0')
  }
  return `#${part(1)}${part(3)}${part(5)}`
}
