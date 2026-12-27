// Echo/prompt filter for the Warp-style block view. The shell integration
// emits OSC 777 ;C (preexec) and ;D (precmd) markers. While the shell is idle
// only those markers reach the terminal; while a command runs everything does.
// While a remote agent command is in flight (t.agentRemote) the wrapper echo
// and machine payloads are hidden as well: 'data' payloads are captured into
// a.raw instead of the visible buffer, 'run' output stays visible.
export const MARK = '\x1b]777;'
const MARK8 = '\x1b]778;'
function partialTailLen(s) {
  for (const M of [MARK, MARK8])
    for (let k = Math.min(s.length, M.length - 1); k > 0; k--)
      if (s.endsWith(M.slice(0, k))) return k
  return 0
}
function nextMark(s, i) {
  const a = s.indexOf(MARK, i), b = s.indexOf(MARK8, i)
  if (a < 0 && b < 0) return {j: -1, pre: null}
  if (b < 0 || (a >= 0 && a < b)) return {j: a, pre: MARK}
  return {j: b, pre: MARK8}
}
// t: {phase:'idle'|'running', fcarry:string, agentRemote?:{token,kind,raw,stage}}.
export function filterBytes(t, bytes) {
  // Plain echo cannot contain an OSC marker. Keep split markers and agent
  // payloads on the parser path even when this chunk contains no escape.
  if(t.phase==='running'&&!t.agentRemote&&!t.fcarry&&!bytes.includes(0x1b))return bytes
  let s = t.fcarry
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  t.fcarry = ''
  let out = '', i = 0
  while (i < s.length) {
    const a = t.agentRemote
    const {j, pre} = nextMark(s, i)
    if (j < 0) {
      const rest = s.slice(i), k = partialTailLen(rest)
      const vis = rest.slice(0, rest.length - k)
      if (a) {
        if (a.stage === 'data') a.raw += vis
        else if (a.stage !== 'echo') out += vis
      } else if (t.phase === 'running') out += vis
      t.fcarry = rest.slice(rest.length - k)
      break
    }
    const seg = s.slice(i, j)
    if (a) {
      if (a.stage === 'data') a.raw += seg
      else if (a.stage !== 'echo') out += seg
    } else if (t.phase === 'running') out += seg
    let e = j + pre.length, end = -1
    while (e < s.length) {
      if (s[e] === '\x07') { end = e + 1; break }
      if (s[e] === '\x1b' && s[e + 1] === '\\') { end = e + 2; break }
      e++
    }
    if (end < 0) { t.fcarry = s.slice(j); break }
    const osc = s.slice(j, end)
    i = end
    if (pre === MARK8) {
      if (a && osc.startsWith(MARK8 + a.token + ';')) {
        let action = osc.slice(MARK8.length + a.token.length + 1)
        if (action.endsWith('\x07')) action = action.slice(0, -1)
        else if (action.endsWith('\x1b\\')) action = action.slice(0, -2)
        if (action === 'begin' && a.stage === 'echo') {
          // A fresh line keeps the run-output marker off the prompt line.
          out += (a.kind === 'data' ? '' : '\n') + osc
          a.stage = a.kind === 'data' ? 'data' : 'pass'
        } else if (/^\d{1,3}$/.test(action)) {
          out += osc
          a.stage = 'done'
        } else out += osc
      } else out += osc
    } else {
      out += osc
      if (osc.startsWith(MARK + 'C')) t.phase = 'running'
      else if (osc.startsWith(MARK + 'D')) t.phase = 'idle'
    }
  }
  const bytesOut = new Uint8Array(out.length)
  for (let i = 0; i < out.length; i++) bytesOut[i] = out.charCodeAt(i)
  return bytesOut
}
