// ui/shell-highlight.mjs — dependency-free, DOM-free shell highlighter for the Flux
// prompt and command headers. highlightShell(code) -> innerHTML-safe HTML: text is
// escaped and whitespace/newlines preserved (render with pre-wrap). Span classes:
// sh-cmd sh-kw sh-flag sh-str sh-var sh-op sh-num sh-comment sh-path.
const ESCAPES = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}
const esc = s => s.replace(/[&<>"]/g, c => ESCAPES[c])
const span = (cls, html) => `<span class="${cls}">${html}</span>`
const text = (cls, s) => span(cls, esc(s))
const KEYWORDS = new Set('if then else elif fi for while until do done case esac function select in time coproc'.split(' '))
const PREFIXES = new Set('sudo env command exec nohup time nice ionice strace ltrace watch xargs'.split(' '))
const SHORT_ARGS = {sudo: 'ugCprtTDRU', env: 'uCS', nice: 'n', ionice: 'cn', strace: 'eopsuEPIbaSO', ltrace: 'eopsu', watch: 'n', xargs: 'ILnPsEda', exec: 'a'}
const LONG_ARGS = new Set('user group close-from prompt role type command-timeout chdir chroot other-user host unset split-string adjustment class classdata interval max-args max-procs max-chars max-lines delimiter eof replace arg-file output trace attach string-limit env path read write'.split(' '))
// Prefix options that take a separate value (sudo -u root, nice -n 5, ...).
const prefixTakesArg = (p, w) => !w.includes('=') && w !== '--' && (w.startsWith('--') ? LONG_ARGS.has(w.slice(2)) : (SHORT_ARGS[p] || '').includes(w[w.length - 1]))
const NUMERIC = /^(?:\d+(?:\.\d+)?|0[xX][0-9a-fA-F]+)$/
const ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)(\+?=)/
const OP_CHARS = '|&;()<>' // unquoted chars that end a word / assignment value
const SPECIAL = '?$!#@*-' // $?, $$, $!, $#, $@, $*, $-
export function highlightShell(code) {
  let src = ''
  try { src = typeof code === 'string' ? code : code == null ? '' : String(code); return render(src) }
  catch { return esc(src) } // never throw in the UI
}
function render(code) {
  const n = code.length, out = []
  let i = 0, expectCmd = true, prefix = null, pendingArg = false, pendingTarget = false
  let forOpen = false, adjacent = false // forOpen: between for/select and `in`; adjacent: previous token was a word (so `#` is not a comment)
  let inCase = false, caseOpen = false, casePattern = false // `case x in pat) cmd;; esac`
  const lineEnd = from => { let j = from; while (j < n && code[j] !== '\n') j++; return j }
  // Balanced $(...)/${...}; quotes are skipped so their )/} do not count.
  function scanBalanced(start, open, close, multiline) {
    let depth = 0, j = start
    while (j < n) {
      const c = code[j]
      if (c === '\n' && !multiline) return -1
      if (c === '\\') { if (!multiline && code[j + 1] === '\n') return -1; j += 2; continue }
      if (c === "'" || c === '"' || c === '`') {
        const q = c
        for (j++; j < n; j++) {
          const d = code[j]
          if (d === '\n' && !multiline) return -1
          if (q !== "'" && d === '\\') j++
          else if (d === q) { j++; break }
        }
        continue
      }
      if (c === open) depth++
      else if (c === close && --depth === 0) return j + 1
      j++
    }
    return -1
  }
  // $VAR, ${...}, $(...), $?, $$, $!, $0-$9, `backtick`; null if `$` is not a var.
  function readVar(start, multiline) {
    if (code[start] === '`') {
      let j = start + 1
      while (j < n && code[j] !== '\n') {
        if (code[j] === '`') { j++; break }
        j += code[j] === '\\' && j + 1 < n && code[j + 1] !== '\n' ? 2 : 1
      }
      return {html: text('sh-var', code.slice(start, j)), end: j}
    }
    const d = code[start + 1]
    if (d === undefined) return null
    if (d === '(' || d === '{') {
      const end = d === '(' ? scanBalanced(start + 1, '(', ')', multiline) : scanBalanced(start + 1, '{', '}', false)
      const stop = end >= 0 ? end : lineEnd(start) // unbalanced: rest of the line
      return {html: text('sh-var', code.slice(start, stop)), end: stop}
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(code.slice(start + 1))
    const end = m ? start + 1 + m[0].length : SPECIAL.includes(d) || (d >= '0' && d <= '9') ? start + 2 : -1
    return end < 0 ? null : {html: text('sh-var', code.slice(start, end)), end}
  }
  // Quoted string, quotes included (&quot; for "); an unterminated quote spans the line.
  function readString(start) {
    if (code[start] === "'") {
      const m = /^'[^'\n]*'?/.exec(code.slice(start)), end = start + m[0].length
      return {html: text('sh-str', code.slice(start, end)), end}
    }
    let j = start + 1, buf = '&quot;'
    while (j < n && code[j] !== '\n') {
      const c = code[j]
      if (c === '"') { buf += '&quot;'; j++; break }
      if (c === '\\' && j + 1 < n && code[j + 1] !== '\n') { buf += esc(code[j] + code[j + 1]); j += 2; continue }
      if (c === '$' || c === '`') { const v = readVar(j, false); if (v) { buf += v.html; j = v.end; continue } }
      let k = j + 1 // plain run inside the string
      while (k < n && '"\n\\$`'.indexOf(code[k]) < 0) k++
      buf += esc(code.slice(j, k)); j = k
    }
    return {html: span('sh-str', buf), end: j}
  }
  // Operators; digit-prefixed redirections (2>, 2>>, 2>&1) are one sh-op token.
  function readOp(at) {
    const c = code[at]
    if (c === '|') return {op: code.startsWith('||', at) ? '||' : code.startsWith('|&', at) ? '|&' : '|', kind: 'sep'}
    if (c === '&') return code.startsWith('&>>', at) ? {op: '&>>', kind: 'redir'} : code.startsWith('&>', at) ? {op: '&>', kind: 'redir'} : {op: code.startsWith('&&', at) ? '&&' : '&', kind: 'sep'}
    if (c === ';') return {op: code.startsWith(';;&', at) ? ';;&' : code.startsWith(';;', at) ? ';;' : code.startsWith(';&', at) ? ';&' : ';', kind: 'semi'}
    if (c === '(') return {op: code.startsWith('((', at) ? '((' : '(', kind: 'open'}
    if (c === ')') return {op: code.startsWith('))', at) ? '))' : ')', kind: 'close'}
    const m = /^(\d*)(<<<|<<-|<<|>>|>\||<>|>&|<&|>|<)/.exec(code.slice(at))
    if (!m) return null
    let op = m[0], kind = 'redir'
    if (m[2] === '>&' || m[2] === '<&') {
      const fd = /^(?:\d+|-)/.exec(code.slice(at + m[0].length))
      if (fd) { op += fd[0]; kind = 'dup' }
    }
    return {op, kind}
  }
  // Non-command word: flag, path, number, or plain text.
  const arg = w => w.startsWith('-') ? text('sh-flag', w) : w.startsWith('~') || w.includes('/') ? text('sh-path', w) : NUMERIC.test(w) ? text('sh-num', w) : esc(w)
  // VAR=value / VAR+=value: VAR is sh-var, = is sh-op, value is plain or string.
  function assignment() {
    const m = ASSIGN.exec(code.slice(i))
    if (!m) return false
    out.push(text('sh-var', m[1]), span('sh-op', esc(m[2])))
    let j = i + m[0].length
    while (j < n) {
      const c = code[j]
      if (c === '\n' || c === ' ' || c === '\t' || c === '\r' || OP_CHARS.includes(c)) break
      if (c === "'" || c === '"') { const s = readString(j); out.push(s.html); j = s.end; continue }
      if (c === '$' || c === '`') { const v = readVar(j, false); if (v) { out.push(v.html); j = v.end } else { out.push('$'); j++ } continue }
      if (c === '\\' && j + 1 < n && code[j + 1] !== '\n') { out.push(esc(code.slice(j, j + 2))); j += 2; continue }
      let k = j + 1 // plain run inside the value
      while (k < n && !'\n \t\r'.includes(code[k]) && !OP_CHARS.includes(code[k]) && !"'\"$`\\".includes(code[k])) k++
      out.push(esc(code.slice(j, k))); j = k
    }
    i = j
    return true
  }
  while (i < n) {
    const c = code[i]
    // Whitespace and newlines are copied verbatim so pre-wrap rendering is exact.
    if (c === '\n' || c === ' ' || c === '\t' || c === '\r') {
      out.push(c); i++; adjacent = false
      if (c === '\n') { expectCmd = !casePattern; prefix = null; pendingArg = false; pendingTarget = false; forOpen = false }
      continue
    }
    // '#' starts a comment only at a word start (not foo#bar, $(date)#suffix or quotes).
    if (c === '#' && !adjacent) {
      const j = lineEnd(i)
      out.push(text('sh-comment', code.slice(i, j))); i = j; pendingArg = false; pendingTarget = false
      continue
    }
    // Strings, variables and substitutions fill command position unless pending.
    if (c === "'" || c === '"' || c === '$' || c === '`') {
      const tok = c === '$' || c === '`' ? readVar(i, true) : readString(i)
      if (!tok) { out.push('$'); i++; adjacent = true; continue }
      const pending = pendingTarget || pendingArg
      pendingTarget = false; pendingArg = false
      out.push(tok.html); i = tok.end; adjacent = true
      if (!pending && expectCmd) { expectCmd = false; prefix = null }
      continue
    }
    // Operators and redirections.
    const op = readOp(i)
    if (op) {
      out.push(span('sh-op', esc(op.op))); i += op.op.length; pendingArg = false; adjacent = false
      if (op.kind === 'redir') { pendingTarget = true; continue }
      pendingTarget = false
      if (op.kind === 'dup') continue
      prefix = null; forOpen = false
      if (op.kind === 'open') expectCmd = op.op !== '((' && !casePattern // '((' is arithmetic
      else if (op.kind === 'close') { casePattern = false; expectCmd = true } // ')' may end a case pattern
      else if (op.kind === 'semi') { if (op.op !== ';' && inCase) casePattern = true; expectCmd = op.op === ';' }
      else expectCmd = !casePattern // | || |& && & (or pattern alternation)
      continue
    }
    // Assignments (FOO=bar, export FOO=bar, env A=1 cmd), except targets/option args.
    if (!pendingTarget && !pendingArg && assignment()) continue
    let j = i
    while (j < n) {
      const d = code[j]
      if (d === '\\' && j + 1 < n && code[j + 1] !== '\n') { j += 2; continue }
      if (d === ' ' || d === '\t' || d === '\r' || d === '\n' || OP_CHARS.includes(d) || d === '$' || d === '`' || d === "'" || d === '"') break
      j++
    }
    const w = code.slice(i, j); i = j; adjacent = true
    if (pendingTarget) { pendingTarget = false; out.push(w.startsWith('~') || w.includes('/') ? text('sh-path', w) : esc(w)); continue }
    if (pendingArg) { pendingArg = false; out.push(arg(w)); continue }
    // Keywords count in command position, after for/case, and in case patterns.
    if (KEYWORDS.has(w) && (expectCmd || (w === 'in' && (caseOpen || forOpen)) || (w === 'esac' && casePattern))) {
      out.push(text('sh-kw', w))
      if (w === 'in' && caseOpen) { caseOpen = false; casePattern = true; forOpen = false; expectCmd = false; prefix = null }
      else if (w === 'in') { forOpen = false; expectCmd = false }
      else if (w === 'esac' && inCase && (casePattern || expectCmd)) { inCase = caseOpen = casePattern = forOpen = false; expectCmd = true; prefix = null }
      else if (expectCmd) {
        if (w === 'case') { inCase = caseOpen = true; casePattern = forOpen = false; expectCmd = false; prefix = null }
        else if (w === 'for' || w === 'select') { forOpen = true; expectCmd = false; prefix = null }
        else { prefix = w === 'time' ? 'time' : null; forOpen = false; expectCmd = true }
      }
      continue
    }
    if (w === '{' || w === '}') { out.push(esc(w)); prefix = null; expectCmd = w === '{' && !casePattern; continue }
    if (w === '!' || w === '=') { out.push(esc(w)); continue }
    // Flags; after a prefix command, remember flags that take a separate value.
    if (w.startsWith('-')) {
      out.push(text('sh-flag', w))
      if (prefix) { if (w === '--') prefix = null; else if (prefixTakesArg(prefix, w)) pendingArg = true }
      else if (expectCmd) expectCmd = false
      continue
    }
    if (expectCmd) {
      if (PREFIXES.has(w)) { out.push(text('sh-cmd', w)); prefix = w; continue }
      if (NUMERIC.test(w)) { out.push(text('sh-num', w)); continue }
      out.push(text('sh-cmd', w)); expectCmd = false; prefix = null
      continue
    }
    out.push(arg(w))
  }
  return out.join('')
}
