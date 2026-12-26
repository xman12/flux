import {strict as assert} from 'node:assert'
import {bufferHtml} from '../ui/buffer-html.mjs'

// Minimal mock of the xterm buffer/cell API used by bufferHtml.
function cell(chars, opts = {}) {
  return {
    getChars: () => chars,
    getWidth: () => opts.width ?? (chars ? 1 : 0),
    isFgDefault: () => opts.fg == null,
    isFgPalette: () => opts.fg != null && opts.fgRgb !== true,
    getFgColor: () => opts.fg ?? 0,
    isBgDefault: () => opts.bg == null,
    isBgPalette: () => opts.bg != null && opts.bgRgb !== true,
    getBgColor: () => opts.bg ?? 0,
    isBold: () => opts.bold ? 1 : 0,
    isItalic: () => opts.italic ? 1 : 0,
    isDim: () => opts.dim ? 1 : 0,
    isUnderline: () => opts.underline ? 1 : 0,
    isStrikethrough: () => opts.strike ? 1 : 0,
    isInverse: () => opts.inverse ? 1 : 0,
    isInvisible: () => opts.invisible ? 1 : 0,
  }
}
function line(text, cells, wrapped = false) {
  return {
    isWrapped: wrapped,
    length: cells.length,
    translateToString: trim => trim ? text.trimEnd() : text,
    getCell: (x) => cells[x] || cell(''),
  }
}
function term(lines) {
  return {buffer: {normal: {
    getNullCell: () => cell(''),
    getLine: y => lines[y],
  }}}
}

// Plain text, trailing spaces trimmed, lines joined.
let r = bufferHtml(term([
  line('hello   ', [cell('h'), cell('e'), cell('l'), cell('l'), cell('o'), cell(' '), cell(' '), cell(' ')]),
  line('world', [cell('w'), cell('o'), cell('r'), cell('l'), cell('d')]),
]), 0, 2)
assert.equal(r.html, 'hello\nworld')
assert.equal(r.text, 'hello\nworld')

// Palette red (theme override) + bold run, then default.
r = bufferHtml(term([
  line('ERR ok', [cell('E', {fg: 1, bold: true}), cell('R', {fg: 1, bold: true}), cell('R', {fg: 1, bold: true}), cell(' '), cell('o'), cell('k')]),
]), 0, 1)
assert.ok(r.html.includes('<span style="color:#ff8891;font-weight:bold">ERR</span>'))
assert.ok(r.html.endsWith(' ok'))

// RGB background and 256-color cube.
r = bufferHtml(term([
  line('x', [cell('x', {fg: 0x123456, fgRgb: true, bg: 196})]),
]), 0, 1)
assert.ok(r.html.includes('color:#123456'))
assert.ok(r.html.includes('background:#ff0000'))

// Inverse swaps fg/bg against defaults.
r = bufferHtml(term([
  line('i', [cell('i', {inverse: true})]),
]), 0, 1)
assert.ok(r.html.includes('color:#101216'))

// Wrapped lines are joined without a newline; HTML is escaped.
r = bufferHtml(term([
  line('<b>', [cell('<'), cell('b'), cell('>')]),
  line('tail', [cell('t'), cell('a'), cell('i'), cell('l')], true),
]), 0, 2)
assert.equal(r.html, '&lt;b&gt;tail')
assert.equal(r.text, '<b>tail')

// Wide char spacer cells are skipped.
r = bufferHtml(term([
  line('日本', [cell('日', {width: 2}), cell('', {width: 0}), cell('本', {width: 2}), cell('', {width: 0})]),
]), 0, 1)
assert.equal(r.html, '日本')

// Range bounds and missing lines are safe.
r = bufferHtml(term([line('a', [cell('a')])]), 0, 5)
assert.equal(r.text, 'a')
console.log('PASS buffer HTML serialization: colors, attributes, wrapping, escaping, wide chars')
