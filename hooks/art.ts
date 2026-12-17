// The desktop app's drawing of the pane. Each part is an SVG strip as wide as its slot: what belongs to the
// right edge is placed from that edge, so a strip is neither scaled nor drawn anew as the pane is resized.
// A Button wraps a strip to make it pressable (a card), and small strips laid over a row's ends draw the
// pick box and the step, each its own press.
// The app asks for the whole pane again on every scroll step and keeps only the pictures whose source did
// not change, so a strip holds nothing that changes without need and only the styles it uses.

export type Scheme = 'auto' | 'light' | 'dark'
export type Tone = 'needs' | 'review' | 'pushed' | 'done' | 'main' | 'fg3'

// A cell of the pane in CSS pixels, a little under the 7.4 the app was seen to draw: texts are then cut
// for a slot that is never wider than the real one.
export const CELL_PX = 7.2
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
  veil: 'rgba(255,255,255,0.62)',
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
  veil: 'rgba(31,31,30,0.62)',
}

const FONT = '-apple-system,"SF Pro Text","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif'
const MONO = '"SF Mono","Cascadia Mono",Consolas,monospace'

// Each class of a strip's body and its rule, in the order they win.
const RULES: [string, string][] = [
  ['text', `text{font-family:${FONT};font-size:14px;fill:var(--fg)}`],
  ['m', `.m{font-family:${MONO};font-size:13.5px}`],
  ['sm', '.sm{font-size:13px}'],
  ['s', '.s{fill:var(--fg2)}'],
  ['b', '.b{font-weight:600}'],
  ['t', '.t{font-size:22px;font-weight:700}'],
  ['act', '.act{fill:var(--act);font-weight:500}'],
  ['red', '.red{fill:var(--red)}'],
  ['warn', '.warn{fill:var(--warn)}'],
  ['r', '.r{text-anchor:end}'],
  ['c', '.c{text-anchor:middle}'],
  ['n', '.n{font-variant-numeric:tabular-nums}'],
  ...Object.keys(LIGHT).flatMap((k): [string, string][] => [
    [`f-${k}`, `.f-${k}{fill:var(--${k})}`],
    [`k-${k}`, `.k-${k}{stroke:var(--${k})}`],
  ]),
]

// The rules and colors the body uses. An SVG drawn as an image follows the app's light or dark mode only
// through the media query; a forced scheme is there for an app whose images do not.
function style(scheme: Scheme, body: string): string {
  const used = new Set([...body.matchAll(/ class="([^"]*)"/g)].flatMap(m => m[1]!.split(' ')))
  if (body.includes('<text')) used.add('text')
  const rules = RULES.filter(([name]) => used.has(name)).map(([, rule]) => rule).join('')
  const colors = Object.keys(LIGHT).filter(k => rules.includes(`var(--${k})`))
  if (colors.length === 0) return rules ? `<style>${rules}</style>` : ''
  const vars = (p: Record<string, string>) => `svg{${colors.map(k => `--${k}:${p[k]}`).join(';')}}`
  const auto = scheme === 'auto' ? `@media (prefers-color-scheme:dark){${vars(DARK)}}` : ''
  return `<style>${vars(scheme === 'dark' ? DARK : LIGHT)}${auto}${rules}</style>`
}

const n = (v: number) => Math.round(v * 10) / 10

// No viewBox: a pixel stays a pixel whatever the width, and "100%" is the slot's right edge.
function svg(h: number, scheme: Scheme, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${h}">${style(scheme, body)}${body}</svg>`
}

// Places what is drawn at negative x from the slot's right edge.
const fromRight = (body: string) => (body ? `<svg x="100%" overflow="visible">${body}</svg>` : '')
// The width between the insets of a card.
const INSET = 'style="width:calc(100% - 32px)"'
// A card's fill; taller than its strip, or starting above it, it shows only its top or bottom corners.
const card = (h: number, y = 0, rx = R) => `<rect y="${y}" width="100%" height="${h}"${rx ? ` rx="${rx}"` : ''} fill="${CARD}"/>`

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
export function capArt(scheme: Scheme, side: 'top' | 'bottom'): string {
  return svg(CAP_H, scheme, card(CAP_H + R, side === 'top' ? 0 : -R))
}

// Where a row's columns sit, counted back from its right edge, at width w: the line counts give way
// first, then the age, then the status narrows and the step, and last the status goes. The step keeps
// stepW, the width of a button laid over it.
export function rowLayout(w: number, stepW = 0) {
  const c = { step: Math.max(124, stepW), size: 58, age: 38, diff: 98, status: 150 }
  const need = () =>
    56 + 140 + (c.status ? c.status + 14 : 0) + (c.diff ? c.diff + 10 : 0) + (c.age ? c.age + 10 : 0) + c.size + 12 + c.step + 16
  if (need() > w) c.diff = 0
  if (need() > w) c.age = 0
  if (need() > w) c.status = Math.max(90, c.status - (need() - w))
  if (need() > w) c.step = Math.max(84, stepW, c.step - (need() - w))
  if (need() > w) c.status = 0
  const stepR = -16
  const sizeR = stepR - c.step - 12
  const ageR = sizeR - c.size - 10
  const diffR = (c.age ? ageR - c.age : sizeR - c.size) - 10
  const left = c.diff ? diffR - c.diff : c.age ? ageR - c.age : sizeR - c.size
  const statusX = left - 14 - c.status
  return { ...c, stepR, sizeR, ageR, diffR, statusX, branchW: Math.max(40, w + (c.status ? statusX : left) - 14 - 56) }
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
  // Drawn in the row when no strip is laid over its end to press: a dim step, or an action under way.
  step: string
  stepTone: 'dim' | 'warn'
  // The width of the step's button laid over the row's end, kept clear of the size.
  stepW?: number
}

export function rowArt(w: number, scheme: Scheme, r: RowArt): string {
  const L = rowLayout(w, r.stepW ?? 0)
  const y = 22
  // The tag keeps its room, the branch name is cut first; where too little of the name would be left, the
  // tag goes.
  const tagW = r.mark ? Math.ceil(textWidth(r.mark, 11.5)) + 14 : 0
  const markW = L.branchW - tagW - 8 >= 48 ? tagW : 0
  const branch = fit(r.branch, L.branchW - (markW ? markW + 8 : 0), 13.5, true)
  const markX = 56 + textWidth(branch, 13.5, true) + 8
  const tag = markW
    ? `<rect x="${n(markX)}" y="9" width="${markW}" height="16" rx="8" class="${r.here ? 'f-fg' : 'f-raised'}"/>` +
      `<text x="${n(markX + markW / 2)}" y="21" class="c ${r.here ? 'f-ink' : 's'}" style="font-size:11.5px">${esc(r.mark)}</text>`
    : ''
  const columns = [
    L.status ? text(L.statusX, y, 'sm s', fit(r.status, L.status, 13)) : '',
    L.diff && r.diff ? text(L.diffR, y, 'sm s n r', fit(r.diff, L.diff, 13)) : '',
    L.age && r.age ? text(L.ageR, y, 'sm s n r', r.age) : '',
    r.size ? text(L.sizeR, y, 'sm s n r', fit(r.size, L.size, 13)) : '',
    r.step ? text(L.stepR, y, `sm r ${r.stepTone === 'warn' ? 'warn' : 's'}`, fit(r.step, L.step, 13)) : '',
  ].join('')
  return svg(
    ROW_H,
    scheme,
    card(ROW_H, 0, 0) +
      (r.open ? `<rect width="100%" height="${ROW_H}" class="f-raised"/>` : '') +
      (r.here ? `<rect width="3" height="${ROW_H}" class="f-fg"/>` : '') +
      chevron(38, 17, r.open) +
      text(56, y, 'm', branch) +
      tag +
      fromRight(columns),
  )
}

// Fades what it covers into the pane's background, whichever mode the app is in: as tall as a picture may
// be, cut to size by the Box it fills.
export const veilArt = (scheme: Scheme) => svg(4096, scheme, '<rect width="100%" height="100%" class="f-veil"/>')

// The pick box laid over a row's start, its own press.
export function boxArt(scheme: Scheme, state: BoxState): string {
  return svg(ROW_H - 2, scheme, `<rect width="${PICK_W}" height="${ROW_H - 2}" fill="#000" fill-opacity="0"/>${checkbox(16, 10, state)}`)
}

// The step laid over a row's end in the accent color: blue means "press to act", and nothing else here.
export function stepArt(scheme: Scheme, label: string): { svg: string; width: number } {
  const width = Math.ceil(textWidth(label, 13) + 16 + 12)
  const body = `<rect width="${width}" height="${ROW_H - 2}" fill="#000" fill-opacity="0"/>${text(width - 16, 22, 'sm r act', label)}`
  return { svg: svg(ROW_H - 2, scheme, body), width }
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
  return { svg: svg(room.height, scheme, body), width }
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
  return { svg: svg(h, scheme, `<path d="${track}" class="f-track"/>${pill}${label}`), width }
}

// The pane's heading: its name, and where the data comes from and how fresh it is; while an action runs,
// what it does, over a bar of how far it is (share, 0 to 1). Drawn in the heading's own room, so neither
// the action's start nor its end moves the list.
export const HEADER_H = 58
export function headerArt(w: number, scheme: Scheme, h: { title: string; subtitle: string; share?: number }): string {
  const busy = h.share !== undefined
  const bar = busy
    ? `<rect y="${HEADER_H - 3}" width="100%" height="3" rx="1.5" class="f-track"/>` +
      `<rect y="${HEADER_H - 3}" width="${n(Math.min(1, Math.max(0.02, h.share!)) * 100)}%" height="3" rx="1.5" class="f-warn"/>`
    : ''
  return svg(HEADER_H, scheme, text(0, 26, 't', h.title) + text(0, 46, `sm ${busy ? 'warn' : 's'}`, fit(h.subtitle, w, 13)) + bar)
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
    // Stretched to the card's width: 1000 units, whatever the pixels.
    const gap = 4
    const free = 1000 - gap * (s.parts.length - 1)
    let x = 0
    const rects = s.parts.map(p => {
      const pw = Math.max(4, (p.bytes / total) * free)
      const r = `<rect x="${n(x)}" width="${n(pw)}" height="10" class="f-${p.tone}"/>`
      x += pw + gap
      return r
    })
    bar =
      `<clipPath id="bar"><rect x="16" y="44" height="10" rx="5" ${INSET}/></clipPath>` +
      `<g clip-path="url(#bar)"><svg x="16" y="44" height="10" viewBox="0 0 1000 10" preserveAspectRatio="none" ${INSET}>${rects.join('')}</svg></g>`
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
  return svg(h, scheme, card(s.roundBottom ? h : h + R) + sentence + bar + key)
}

// The storage card's foot: the build output, a hairline above it; reserve keeps room for its button.
export const BUILD_H = 48
export function buildArt(w: number, scheme: Scheme, b: { lead: string; rest: string; reserve: number }): string {
  const room = w - 32 - b.reserve
  const lead = fit(b.lead, room, 14)
  const restW = room - textWidth(lead, 14)
  const rest = restW > 40 ? fit(b.rest, restW, 13) : ''
  return svg(
    BUILD_H,
    scheme,
    `${card(BUILD_H + R, -R)}<rect x="16" height="1" class="f-sep" ${INSET}/>` +
      `<text x="16" y="29">${esc(lead)}<tspan class="s sm">${esc(rest)}</tspan></text>`,
  )
}
