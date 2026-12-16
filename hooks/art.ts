// The desktop app's drawing of the pane. Each part is an SVG strip at the pane's width in design pixels,
// which the app scales to its slot. A Button wraps a strip to make it pressable (a card), and small
// strips laid over a row's ends draw the pick box and the step, each its own press.

export type Scheme = 'auto' | 'light' | 'dark'
export type Tone = 'needs' | 'review' | 'pushed' | 'done' | 'main' | 'fg3'

// A cell of the pane in CSS pixels, a little over the 7.4 the app was seen to draw: a strip is then never
// narrower than its slot, and the app scales it down instead of leaving a gap at its end.
export const CELL_PX = 7.8
export const ROW_H = 34
export const CAP_H = 10
export const PICK_W = 40
const R = 10
// The native card fill (#8887801A), so the native parts drawn inside a card match it.
const CARD = 'rgba(136,135,128,0.1)'

const LIGHT: Record<string, string> = {
  fg: '#1D1D1F',
  fg2: '#6E6E73',
  fg3: '#8E8E93',
  // Text on a fill of fg.
  ink: '#FFFFFF',
  act: '#0066CC',
  red: '#D70015',
  warn: '#C93400',
  raised: 'rgba(120,120,128,0.16)',
  track: 'rgba(120,120,128,0.14)',
  chosen: '#FFFFFF',
  edge: 'rgba(0,0,0,0.1)',
  box: 'rgba(60,60,67,0.6)',
  sep: 'rgba(60,60,67,0.14)',
  needs: '#FF9500',
  review: '#5856D6',
  pushed: '#8E8E93',
  done: '#34C759',
  main: '#C7C7CC',
}
const DARK: Record<string, string> = {
  fg: '#F5F5F7',
  fg2: '#98989D',
  fg3: '#8E8E93',
  ink: '#1D1D1F',
  act: '#3F9EFF',
  red: '#FF453A',
  warn: '#FF9F0A',
  raised: 'rgba(120,120,128,0.24)',
  track: 'rgba(120,120,128,0.24)',
  chosen: '#636366',
  edge: 'rgba(0,0,0,0)',
  box: 'rgba(235,235,245,0.5)',
  sep: 'rgba(84,84,88,0.6)',
  needs: '#FF9F0A',
  review: '#5E5CE6',
  pushed: '#8E8E93',
  done: '#30D158',
  main: 'rgba(235,235,245,0.3)',
}

const FONT = '-apple-system,"SF Pro Text","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif'
const MONO = '"SF Mono","Cascadia Mono",Consolas,monospace'
const vars = (p: Record<string, string>) =>
  Object.entries(p)
    .map(([k, v]) => `--${k}:${v}`)
    .join(';')
const fills = Object.keys(LIGHT)
  .map(k => `.f-${k}{fill:var(--${k})}.k-${k}{stroke:var(--${k})}`)
  .join('')

// An SVG drawn as an image follows the app's light or dark mode only through the media query; a forced
// scheme is there for an app whose images do not.
function style(scheme: Scheme): string {
  const auto = scheme === 'auto' ? `@media (prefers-color-scheme:dark){svg{${vars(DARK)}}}` : ''
  return (
    `<style>svg{${vars(scheme === 'dark' ? DARK : LIGHT)}}${auto}` +
    `text{font-family:${FONT};font-size:14px;fill:var(--fg)}` +
    `.m{font-family:${MONO};font-size:13.5px}.sm{font-size:13px}.s{fill:var(--fg2)}.b{font-weight:600}` +
    `.t{font-size:22px;font-weight:700}.act{fill:var(--act);font-weight:500}.red{fill:var(--red)}.warn{fill:var(--warn)}` +
    `.r{text-anchor:end}.c{text-anchor:middle}.n{font-variant-numeric:tabular-nums}${fills}</style>`
  )
}

const n = (v: number) => Math.round(v * 10) / 10

function svg(w: number, h: number, scheme: Scheme, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${h}" viewBox="0 0 ${n(w)} ${h}">${style(scheme)}${body}</svg>`
}

export const esc = (s: string) =>
  s.replace(/[&<>"]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'))

// An estimate of the drawn width, a little generous so a cut text never runs into the next column.
// shortcut: per-glyph classes, not font metrics; an SVG image cannot measure its own text.
export function textWidth(s: string, px: number, mono = false): number {
  if (mono) return s.length * px * 0.6
  let em = 0
  for (const ch of s) {
    em += /[iljI.,:;'|!]/.test(ch)
      ? 0.28
      : /[ ftr()[\]]/.test(ch)
        ? 0.36
        : /[mwMW@%]/.test(ch)
          ? 0.86
          : /[A-Z]/.test(ch)
            ? 0.64
            : /[0-9]/.test(ch)
              ? 0.57
              : 0.54
  }
  return em * px
}

// The text cut with an ellipsis to fit max pixels.
export function fit(s: string, max: number, px: number, mono = false): string {
  if (textWidth(s, px, mono) <= max) return s
  const chars = [...s]
  while (chars.length > 1 && textWidth(`${chars.join('')}…`, px, mono) > max) chars.pop()
  return `${chars.join('').trimEnd()}…`
}

const text = (x: number, y: number, cls: string, s: string) =>
  `<text x="${n(x)}" y="${y}"${cls ? ` class="${cls}"` : ''}>${esc(s)}</text>`

const chevron = (x: number, cy: number, open: boolean) =>
  `<path d="${open ? `M${x} ${cy - 2} l4 4 l4 -4` : `M${x + 2} ${cy - 4} l4 4 l-4 4`}" fill="none" class="k-fg3" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`

export type BoxState = 'on' | 'off' | 'dim'
const checkbox = (x: number, y: number, state: BoxState) =>
  state === 'on'
    ? `<rect x="${x}" y="${y}" width="14" height="14" rx="4" class="f-act"/><path d="M${x + 3.5} ${y + 7.2} l2.6 2.6 l4.6 -5.2" fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
    : `<rect x="${x + 0.6}" y="${y + 0.6}" width="12.8" height="12.8" rx="3.6" fill="none" class="k-box" stroke-width="1.2"${state === 'dim' ? ' opacity="0.35"' : ''}/>`

// A card's top or bottom edge, rounded: the rows between are square, so a details panel fits anywhere.
export function capArt(w: number, scheme: Scheme, side: 'top' | 'bottom'): string {
  const d =
    side === 'top'
      ? `M0 ${CAP_H} A${R} ${R} 0 0 1 ${R} 0 H${n(w - R)} A${R} ${R} 0 0 1 ${n(w)} ${R} V${CAP_H} Z`
      : `M0 0 V${CAP_H - R} A${R} ${R} 0 0 0 ${R} ${CAP_H} H${n(w - R)} A${R} ${R} 0 0 0 ${n(w)} ${CAP_H - R} V0 Z`
  return svg(w, CAP_H, scheme, `<path d="${d}" fill="${CARD}"/>`)
}

// Where a row's columns sit at width w: the line counts give way first, then the age, then the status
// narrows and the step, and last the status goes.
export function rowLayout(w: number) {
  const c = { step: 124, size: 58, age: 38, diff: 98, status: 150 }
  const need = () =>
    56 + 140 + (c.status ? c.status + 14 : 0) + (c.diff ? c.diff + 10 : 0) + (c.age ? c.age + 10 : 0) + c.size + 12 + c.step + 16
  if (need() > w) c.diff = 0
  if (need() > w) c.age = 0
  if (need() > w) c.status = Math.max(90, c.status - (need() - w))
  if (need() > w) c.step = Math.max(84, c.step - (need() - w))
  if (need() > w) c.status = 0
  const stepR = w - 16
  const sizeR = stepR - c.step - 12
  const ageR = sizeR - c.size - 10
  const diffR = (c.age ? ageR - c.age : sizeR - c.size) - 10
  const left = c.diff ? diffR - c.diff : c.age ? ageR - c.age : sizeR - c.size
  const statusX = left - 14 - c.status
  return { ...c, stepR, sizeR, ageR, diffR, statusX, branchW: Math.max(40, (c.status ? statusX : left) - 14 - 56) }
}

export type RowArt = {
  open: boolean
  branch: string
  // A tag after the branch: no live session works there, or this session does.
  mark: string
  // This session's worktree: its tag is solid and a bar runs down the row's start.
  here: boolean
  status: string
  diff: string
  age: string
  size: string
  // Drawn in the row when no strip is laid over its end to press: a dim step, or a removal under way.
  step: string
  stepTone: 'dim' | 'warn' | ''
  dim: boolean
}

export function rowArt(w: number, scheme: Scheme, r: RowArt): string {
  const L = rowLayout(w)
  const y = 22
  // The tag keeps its room; the branch name is cut first.
  const markW = r.mark ? Math.ceil(textWidth(r.mark, 11.5)) + 14 : 0
  const branch = fit(r.branch, Math.max(40, L.branchW - (markW ? markW + 8 : 0)), 13.5, true)
  const markX = 56 + textWidth(branch, 13.5, true) + 8
  const body = [
    chevron(38, 17, r.open),
    text(56, y, 'm', branch),
    markW
      ? `<rect x="${n(markX)}" y="9" width="${markW}" height="16" rx="8" class="${r.here ? 'f-fg' : 'f-raised'}"/>` +
        `<text x="${n(markX + markW / 2)}" y="21" class="c ${r.here ? 'f-ink' : 's'}" style="font-size:11.5px">${esc(r.mark)}</text>`
      : '',
    L.status ? text(L.statusX, y, 'sm s', fit(r.status, L.status, 13)) : '',
    L.diff && r.diff ? text(L.diffR, y, 'sm s n r', fit(r.diff, L.diff, 13)) : '',
    L.age && r.age ? text(L.ageR, y, 'sm s n r', r.age) : '',
    r.size ? text(L.sizeR, y, 'sm s n r', fit(r.size, L.size, 13)) : '',
    r.step ? text(L.stepR, y, `sm r ${r.stepTone === 'warn' ? 'warn' : 's'}`, fit(r.step, L.step, 13)) : '',
  ].join('')
  return svg(
    w,
    ROW_H,
    scheme,
    `<rect width="${n(w)}" height="${ROW_H}" fill="${CARD}"/>${r.open ? `<rect width="${n(w)}" height="${ROW_H}" class="f-raised"/>` : ''}` +
      (r.here ? `<rect width="3" height="${ROW_H}" class="f-fg"/>` : '') +
      (r.dim ? `<g opacity="0.45">${body}</g>` : body),
  )
}

// The pick box laid over a row's start, its own press.
export function boxArt(scheme: Scheme, state: BoxState): string {
  return svg(PICK_W, ROW_H - 2, scheme, `<rect width="${PICK_W}" height="${ROW_H - 2}" fill="#000" fill-opacity="0"/>${checkbox(16, 10, state)}`)
}

// The step laid over a row's end in the accent color: blue means "press to act", and nothing else here.
export function stepArt(scheme: Scheme, label: string, dim: boolean): { svg: string; width: number } {
  const width = Math.ceil(textWidth(label, 13) + 16 + 12)
  const body = `<rect width="${width}" height="${ROW_H - 2}" fill="#000" fill-opacity="0"/>${text(width - 16, 22, `sm r ${dim ? 's' : 'act'}`, label)}`
  return { svg: svg(width, ROW_H - 2, scheme, body), width }
}

// A group's heading above its card: its dot, the fold chevron, its name and count. reserve keeps room at
// the end for a button laid over it.
export const HEAD_H = 36
export function groupArt(
  w: number,
  scheme: Scheme,
  g: { tone: Tone; title: string; meta: string; folded: boolean; reserve: number },
): string {
  const titleW = textWidth(g.title, 14.5) * 1.04
  const metaX = 36 + titleW + 10
  return svg(
    w,
    HEAD_H,
    scheme,
    `<circle cx="8" cy="19.5" r="4" class="f-${g.tone}"/>${chevron(20, 19.5, !g.folded)}` +
      `<text x="36" y="24" class="b" style="font-size:14.5px">${esc(g.title)}</text>` +
      text(metaX, 24, 'sm s n', fit(g.meta, Math.max(20, w - metaX - g.reserve - 8), 13)),
  )
}

// A pill button laid over a strip's end: a gray rounded fill and its label, red where it deletes.
export function pillArt(
  scheme: Scheme,
  label: string,
  tone: 'red' | 'warn' | '',
  room: { height: number; right: number },
): { svg: string; width: number } {
  const pw = Math.ceil(textWidth(label, 13.5) + 26)
  const width = pw + room.right
  const top = (room.height - 28) / 2
  const body =
    `<rect x="0" y="${top}" width="${pw}" height="28" rx="7" class="f-raised"/>` +
    `<text x="${n(pw / 2)}" y="${n(top + 18.5)}" class="c ${tone}" style="font-size:13.5px">${esc(label)}</text>`
  return { svg: svg(width, room.height, scheme, body), width }
}

// One segment of the filter control, its own press; the first and last round the track's ends.
export function segmentArt(
  scheme: Scheme,
  s: { label: string; count: string; chosen: boolean; first: boolean; last: boolean },
): { svg: string; width: number } {
  const h = 32
  const width = Math.ceil(textWidth(`${s.label} ${s.count}`, 13.5) + 28)
  const l = s.first ? 8 : 0
  const r = s.last ? 8 : 0
  const track = `M${l} 0 H${width - r} ${r ? `A${r} ${r} 0 0 1 ${width} ${r} V${h - r} A${r} ${r} 0 0 1 ${width - r} ${h}` : `V${h}`} H${l} ${l ? `A${l} ${l} 0 0 1 0 ${h - l} V${l} A${l} ${l} 0 0 1 ${l} 0` : `H0 V0`} Z`
  const pill = s.chosen
    ? `<rect x="2.5" y="2.5" width="${width - 5}" height="${h - 5}" rx="6.5" class="f-chosen k-edge" stroke-width="0.5"/>`
    : ''
  const label = `<text x="${n(width / 2)}" y="21" class="c" style="font-size:13.5px${s.chosen ? ';font-weight:600' : ''}">${esc(s.label)} <tspan class="s n">${esc(s.count)}</tspan></text>`
  return { svg: svg(width, h, scheme, `<path d="${track}" class="f-track"/>${pill}${label}`), width }
}

// The pane's heading: its name, and where the data comes from and how fresh it is.
export const HEADER_H = 58
export function headerArt(w: number, scheme: Scheme, h: { title: string; subtitle: string }): string {
  return svg(w, HEADER_H, scheme, text(0, 26, 't', h.title) + text(0, 48, 'sm s', fit(h.subtitle, w, 13)))
}

// The storage card's top: the sentence, the bar split by group (the pane's one bold element) and its key.
export function storageArt(
  w: number,
  scheme: Scheme,
  s: {
    lead: string
    strong: string
    rest: string
    parts: { tone: Tone; title: string; bytes: number; label: string }[]
    roundBottom: boolean
  },
): string {
  const room = w - 32
  const leadW = textWidth(s.lead, 14)
  const strongW = textWidth(s.strong, 14) * 1.05
  const rest = fit(s.rest, Math.max(0, room - leadW - strongW), 13)
  const sentence = `<text x="16" y="30">${esc(s.lead)}<tspan class="b">${esc(s.strong)}</tspan><tspan class="s sm">${esc(rest)}</tspan></text>`
  const total = s.parts.reduce((t, p) => t + p.bytes, 0)
  let bar = ''
  if (total > 0) {
    const gap = 3
    const free = room - gap * (s.parts.length - 1)
    let x = 16
    bar =
      `<clipPath id="bar"><rect x="16" y="44" width="${n(room)}" height="10" rx="5"/></clipPath><g clip-path="url(#bar)">` +
      s.parts
        .map(p => {
          const pw = Math.max(3, (p.bytes / total) * free)
          const r = `<rect x="${n(x)}" y="44" width="${n(pw)}" height="10" class="f-${p.tone}"/>`
          x += pw + gap
          return r
        })
        .join('') +
      '</g>'
  }
  // The key, wrapped onto more lines where the card is narrow.
  let lx = 16
  let ly = total > 0 ? 80 : 58
  const key = s.parts
    .map(p => {
      const label = `${p.title} ${p.label}`
      const iw = 14 + textWidth(label, 13)
      if (lx > 16 && lx + iw > w - 16) {
        lx = 16
        ly += 22
      }
      const item = `<circle cx="${n(lx + 4)}" cy="${ly - 4.5}" r="4" class="f-${p.tone}"/>${text(lx + 14, ly, 'sm s', label)}`
      lx += iw + 20
      return item
    })
    .join('')
  const h = (s.parts.length ? ly : 30) + 18
  const card = s.roundBottom
    ? `<rect width="${n(w)}" height="${h}" rx="${R}" fill="${CARD}"/>`
    : `<path d="M0 ${h} V${R} A${R} ${R} 0 0 1 ${R} 0 H${n(w - R)} A${R} ${R} 0 0 1 ${n(w)} ${R} V${h} Z" fill="${CARD}"/>`
  return svg(w, h, scheme, card + sentence + bar + key)
}

// The storage card's foot: the build output, a hairline above it; reserve keeps room for its button.
export const BUILD_H = 48
export function buildArt(w: number, scheme: Scheme, b: { lead: string; rest: string; reserve: number }): string {
  const card = `<path d="M0 0 H${n(w)} V${BUILD_H - R} A${R} ${R} 0 0 1 ${n(w - R)} ${BUILD_H} H${R} A${R} ${R} 0 0 1 0 ${BUILD_H - R} Z" fill="${CARD}"/>`
  const sep = `<rect x="16" y="0" width="${n(w - 32)}" height="1" class="f-sep"/>`
  const leadW = textWidth(b.lead, 14)
  const rest = fit(b.rest, Math.max(0, w - 32 - b.reserve - leadW), 13)
  return svg(w, BUILD_H, scheme, `${card}${sep}<text x="16" y="29">${esc(b.lead)}<tspan class="s sm">${esc(rest)}</tspan></text>`)
}
