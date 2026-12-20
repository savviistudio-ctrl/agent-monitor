// The six gremlins, drawn from code. Each is a handful of numbers (its shape,
// its wash colors, where its eyes, mouth and paws sit), and drawGremlin draws
// any of them in any pose, in a 52 x 72 box. art/gremlins holds the drawings
// these follow.

export type GremlinPose = 'work' | 'think' | 'wait' | 'quiet' | 'stuck' | 'walk'

export type Character = {
  name: string
  /** Body outline, in the 52 x 72 box. */
  shape: string
  /** The wash, light to deep; accent is the gremlin's own color. */
  light: string
  accent: string
  deep: string
  /** Texture stripes and the inner rim. */
  shade: string
  /** Mouth, paws and feet, and the gremlin's color for text. */
  dark: string
  /** x of each eye, and their height. */
  eyes: number[]
  eyeY: number
  /** Eye width, height and pupil radius. */
  eye: [number, number, number]
  /** Mouth center x and baseline y; Pip has none. */
  mouth?: [number, number]
  /** Resting paws: left x, right x, y, width, height. */
  paws: [number, number, number, number, number]
  /** Walking feet: left x, right x, y. */
  feet: [number, number, number]
  /** Drawn under the eyes (ears, curl) and over them (glasses). */
  under?: string
  over?: string
}

type Extra = Pick<Character, 'eyes' | 'eyeY' | 'paws'> & Partial<Character>

const gremlinOf = (name: string, shape: string, wash: string, shade: string, dark: string, extra: Extra): Character => {
  const [light, accent, deep] = wash.split(' ') as [string, string, string]
  return { name, shape, light, accent, deep, shade, dark, eye: [4.35, 5.1, 2.22], feet: [13, 30, 61], ...extra }
}
const paws = (y: number): Character['paws'] => [15.1, 27.7, y, 9.2, 4.7]

export const CHARACTERS: readonly Character[] = [
  gremlinOf(
    'Grem',
    'M7 5L20.2 15.7Q26 14.2 31.8 15.7L45 5L41.2 22.9Q44 27 44 32L44 50C44 59.4 36.4 67 27 67L25 67C15.6 67 8 59.4 8 50L8 32Q8 27 10.8 22.9Z',
    '#50ccbb #2bb3a3 #008580', '#006065', '#228c7f',
    {
      eyes: [19, 33], eyeY: 31, eye: [4.8, 5.6, 2.5], mouth: [26, 41.6], paws: [13, 28, 45, 11, 5.6], feet: [13, 30, 62],
      under: '<path d="M10.4 10.6L19.6 18Q16 20 13.2 22ZM41.6 10.6L32.4 18Q36 20 38.8 22Z" fill="#b9ebe3" stroke="#162831" stroke-width=".23"/>',
    },
  ),
  gremlinOf(
    'Pip',
    'M5.6 27.5Q8 26 12.7 24C13 17 18 12.6 26 13C36 13 43 21 38 32Q36 36 40 40C53 56 39 66 26 65C10 65 1 53 12 39Q15.4 35 13.1 30Q9.2 29 5.6 27.5Z',
    '#c4cff5 #94a6df #758bc6', '#586fa8', '#586fa8',
    { eyes: [21], eyeY: 25, paws: paws(40) },
  ),
  gremlinOf(
    'Delta',
    'M19 21Q26 7 33 21Q39 34 47 51Q52 65 38 65Q25 64.2 14 65Q0 65 5 51Q11 37 19 21Z',
    '#f6d7c9 #e6a79a #cb867d', '#aa625b', '#aa625b',
    { eyes: [20.3, 31.7], eyeY: 38, mouth: [26, 46.5], paws: paws(49.4) },
  ),
  gremlinOf(
    'Curl',
    'M19 31C10 26 15 13 27 13C41 13 43 26 35 32C54 40 48 65 26 65C1 65 0 37 19 31Z',
    '#f8edff #e9cff7 #cca9df', '#9777aa', '#9777aa',
    {
      eyes: [18.3, 29.7], eyeY: 45, mouth: [24, 53.5], paws: paws(56.4),
      under: '<path d="M18 31.4C21 30 28 32 29.5 25C31 18 20 18 21 24Q21.7 27 24 24.5M35 32Q32 34 29 34" fill="none" stroke="#16141b" stroke-width="1.1" stroke-linecap="round"/>',
    },
  ),
  gremlinOf(
    'Moss',
    'M18 20C18 9 34 9 34 20Q34 26 39 22C48 16 53 29 45 35Q40 39 44 47C51 64 40 68 30 64Q26 62 21 64C8 68 3 60 8 47Q12 39 6 35C-2 28 5 16 14 23Q18 26 18 20Z',
    '#dbe9c9 #afc99a #8aa97c', '#658355', '#658355',
    { eyes: [20.3, 31.7], eyeY: 36, mouth: [26, 44.5], paws: paws(47.4) },
  ),
  gremlinOf(
    'Specs',
    'M3.5 54C4 36 10 13 16 13Q21 13 25 24Q26 27 27 24Q32 13 36 13C43 13 48 39 48.5 54C49 68 36 69 34 57C32 44 20 44 18 57C16 69 3 68 3.5 54Z',
    '#cce9f3 #91c4da #73a8c4', '#497f9b', '#497f9b',
    {
      eyes: [19.2, 32.8], eyeY: 34, mouth: [26, 42.5], paws: [11.7, 33.1, 45, 7.2, 4], feet: [6.5, 36.5, 61],
      over: '<g stroke="#000" fill="none" stroke-width="1.22" stroke-linecap="round"><circle cx="19.2" cy="34" r="5.4"/><circle cx="32.8" cy="34" r="5.4"/><path d="M10 34H13.8M24.6 34Q26 33.6 27.4 34M38.2 34H42"/></g>',
    },
  ),
]

/** One repeat of the wash's diagonal stripes: y, height, light (else shade), opacity. */
const STRIPES: [number, number, boolean, number][] = [
  [0, 2.4, false, 0.1], [2.2, 2.8, true, 0.18], [4.4, 2.6, true, 0.1],
  [6.6, 2.5, false, 0.13], [8.8, 3, true, 0.15], [11, 2.4, false, 0.08],
]
const SHINE = 'M10 51l7-3.5-3 1.7zM29 57l4-2-1 .65zM34 44l5-2.5-2 1.2zM18 29l4-2-2 1.2zM24 18l4-2-1 .7z'

const r2 = (v: number): number => Math.round(v * 100) / 100

/** One gremlin in one pose, in its 52 x 72 box. `textured` adds the wash's stripes. */
export function drawGremlin(ch: Character, pose: GremlinPose, textured = true): string {
  const id = ch.name
  const [rx, ry, pr] = ch.eye
  let s =
    `<defs><linearGradient id="gw-${id}" x2=".65" y2="1"><stop stop-color="${ch.light}"/>` +
    `<stop offset=".64" stop-color="${ch.accent}"/><stop offset="1" stop-color="${ch.deep}"/></linearGradient>` +
    `<clipPath id="gc-${id}"><path d="${ch.shape}"/></clipPath>`
  if (textured) {
    s +=
      `<pattern id="gt-${id}" width="100" height="13.2" patternUnits="userSpaceOnUse" patternTransform="rotate(-26 26 36)">` +
      STRIPES.map(([y, h, lit, o]) => `<rect y="${y}" width="100" height="${h}" fill="${lit ? ch.light : ch.shade}" fill-opacity="${o}"/>`).join('') +
      `</pattern>`
  }
  // Black outline, then the wash, texture, rim and shine clipped to the body.
  s +=
    `</defs><path d="${ch.shape}" stroke="#000" stroke-width="3.5" stroke-linejoin="round"/>` +
    `<g clip-path="url(#gc-${id})"><rect width="52" height="72" fill="url(#gw-${id})"/>` +
    (textured ? `<rect width="52" height="72" fill="url(#gt-${id})"/>` : '') +
    `<path d="${ch.shape}" fill="none" stroke="${ch.shade}" stroke-opacity=".14" stroke-width="4" transform="translate(-2 -2)"/>` +
    `<path fill="#fff" d="${SHINE}"/></g>${ch.under ?? ''}`

  // Pupils look down-left at work, up while thinking, ahead otherwise, and sink when stuck.
  const [dx, dy] =
    pose === 'work' || pose === 'walk' ? [-0.446 * rx, 0.09 * ry]
    : pose === 'think' ? [-1.4, -1.2]
    : [0, pose === 'stuck' ? 2.5 : 0.6]
  const eyes = ch.eyes
    .map(
      x =>
        `<ellipse cx="${x}" cy="${ch.eyeY}" rx="${rx}" ry="${ry}" fill="#fff" stroke="#161c25" stroke-width=".26"/>` +
        `<circle cx="${r2(x + dx)}" cy="${r2(ch.eyeY + dy)}" r="${pr}" fill="#1d2230"/>`,
    )
    .join('')
  // Waiting and stuck, a lid comes down over the top of the eyes.
  const lid = pose === 'wait' ? 1 : pose === 'stuck' ? 2.2 : 0
  const mid = (ch.eyes[0]! + ch.eyes[ch.eyes.length - 1]!) / 2
  s += lid
    ? `<g class="eye tb"><clipPath id="gl-${id}-${pose}"><rect x="${r2(mid - 14)}" y="${r2(ch.eyeY - lid)}" width="28" height="12"/></clipPath>` +
      `<g clip-path="url(#gl-${id}-${pose})">${eyes}</g></g>`
    : `<g class="eye tb">${eyes}</g>`
  s += ch.over ?? ''

  if (ch.mouth) {
    const [mx, my] = ch.mouth
    const line = (d: string): string => `<path d="${d}" fill="none" stroke="${ch.dark}" stroke-width="1.5" stroke-linecap="round"/>`
    s +=
      pose === 'think' ? `<circle cx="${mx}" cy="${r2(my + 0.6)}" r="1.4" fill="${ch.dark}"/>`
      : pose === 'wait' || pose === 'walk' ? line(`M${r2(mx - 4)} ${r2(my - 0.6)}q4 3.4 8 0`)
      : pose === 'quiet' ? line(`M${r2(mx - 3)} ${r2(my + 0.4)}h6`)
      : pose === 'stuck' ? line(`M${r2(mx - 3.5)} ${r2(my + 1)}q1.75-1.2 3.5 0t3.5 0`)
      : line(`M${r2(mx - 3)} ${my}q3 1.6 6 0`)
  }
  if (pose === 'wait' || pose === 'stuck') {
    const [a, b, y, w, h] = ch.paws
    s += [a, b].map(x => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${ch.dark}"/>`).join('')
  } else if (pose === 'walk') {
    const [a, b, y] = ch.feet
    s += [a, b].map(x => `<rect x="${x}" y="${y}" width="9" height="8" rx="4" fill="${ch.dark}"/>`).join('')
  }
  return s
}
