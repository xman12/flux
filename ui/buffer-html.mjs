// Serialize a range of the xterm normal buffer into static HTML keeping
// ANSI colors and attributes, so finished blocks stay cheap and searchable.
import {colors} from './appearance-data.mjs'
const FG = '#dee3eb', BG = '#101216'
// Palette 0-15 mirrors the app theme overrides in main.js.
const P16 = ['#2e3436', '#ff8891', '#8ce1af', '#efd48b', '#85b5ff', '#c8a4fc', '#77dcd3', '#d3d7cf',
  '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec']
const rgb = (r, g, b) => '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)
function palette(i) {
  if (i < 16) return P16[i]
  if (i < 232) {
    const n = i - 16, steps = [0, 95, 135, 175, 215, 255]
    return rgb(steps[Math.floor(n / 36)], steps[Math.floor(n / 6) % 6], steps[n % 6])
  }
  const v = 8 + (i - 232) * 10
  return rgb(v, v, v)
}
const hex = n => '#' + (n >>> 0).toString(16).padStart(6, '0')
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Lines [first, end) of the normal buffer. Returns {html, text}.
export function bufferHtml(term, first, end, themed=false) {
  const ansi = i => themed && i<16 ? 'var(--term-'+colors[i+4]+')' : palette(i)
  const buf = term.buffer.normal
  const cell = buf.getNullCell()
  let html = '', text = ''
  const last = end
  for (let y = Math.max(0, first); y < last; y++) {
    const line = buf.getLine(y)
    if (!line) continue
    if (!line.isWrapped && (html || text)) { html += '\n'; text += '\n' }
    text += line.translateToString(true)
    let endX = line.length
    while (endX > 0) {
      const c = line.getCell(endX - 1, cell)
      if (c.getWidth() !== 0 && c.getChars() && c.getChars() !== ' ') break
      endX--
    }
    let run = '', runKey = null
    const flush = () => {
      if (!run) return
      html += runKey ? '<span style="' + runKey + '">' + esc(run) + '</span>' : esc(run)
      run = ''
    }
    for (let x = 0; x < endX; x++) {
      const c = line.getCell(x, cell)
      if (c.getWidth() === 0) continue
      let fg = c.isFgDefault() ? FG : c.isFgPalette() ? ansi(c.getFgColor()) : hex(c.getFgColor())
      let bg = c.isBgDefault() ? null : c.isBgPalette() ? ansi(c.getBgColor()) : hex(c.getBgColor())
      if (c.isInverse()) { const f = fg; fg = bg || (themed ? "var(--term-background)" : BG); bg = f === FG ? (themed ? "var(--term-foreground)" : null) : f }
      const styles = []
      if (fg !== FG) styles.push('color:' + fg)
      if (bg) styles.push('background:' + bg)
      if (c.isBold()) styles.push('font-weight:bold')
      if (c.isItalic()) styles.push('font-style:italic')
      const deco = []
      if (c.isUnderline()) deco.push('underline')
      if (c.isStrikethrough()) deco.push('line-through')
      if (deco.length) styles.push('text-decoration:' + deco.join(' '))
      if (c.isDim()) styles.push('opacity:.65')
      if (c.isInvisible()) styles.push('visibility:hidden')
      const key = styles.join(';')
      if (key !== runKey) { flush(); runKey = key }
      run += c.getChars() || ' '
    }
    flush()
  }
  return { html, text: text.trim() }
}
