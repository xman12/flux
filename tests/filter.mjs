import {strict as assert} from 'node:assert'
import {filterBytes, MARK} from '../ui/filter.mjs'

const enc = s => Uint8Array.from(s, c => c.charCodeAt(0))
const dec = b => Array.from(b, c => String.fromCharCode(c)).join('')
const t = {phase: 'idle', fcarry: ''}
const feed = s => dec(filterBytes(t, enc(s)))

// Idle: prompt and echo are hidden, markers pass, C opens the running phase.
assert.equal(feed('user@mac ~ % ls -la\r'), '')
assert.equal(t.phase, 'idle')
assert.equal(feed(MARK + 'Cls -la\x07'), MARK + 'Cls -la\x07')
assert.equal(t.phase, 'running')
// Running: output passes verbatim, including escapes and high bytes.
assert.equal(feed('total 8\r\n\x1b[32mdir\x1b[0m caf\u00e9'), 'total 8\r\n\x1b[32mdir\x1b[0m caf\u00e9')
// D closes the command; the following prompt is hidden again.
assert.equal(feed(MARK + 'D0;/Users/x\x07user@mac ~ % '), MARK + 'D0;/Users/x\x07')
assert.equal(t.phase, 'idle')
assert.equal(feed('echo next\r'), '')
// Marker split across chunks is reassembled and still switches phase.
assert.equal(feed(MARK.slice(0, 4)), '')
assert.equal(feed(MARK.slice(4) + 'Cecho next\x07out'), MARK + 'Cecho next\x07out')
assert.equal(t.phase, 'running')
assert.equal(feed('put' + MARK + 'D1;/x\x07tail'), 'put' + MARK + 'D1;/x\x07')
assert.equal(t.phase, 'idle')
assert.equal(feed('prompt again'), '')
// ST terminator variant works too.
assert.equal(feed(MARK + 'Ccmd\x1b\\'), MARK + 'Ccmd\x1b\\')
assert.equal(t.phase, 'running')
assert.equal(feed(MARK + 'D0;/x\x1b\\'), MARK + 'D0;/x\x1b\\')
assert.equal(t.phase, 'idle')
// Incomplete marker tail is carried, never leaked or duplicated.
assert.equal(feed('noise' + MARK + 'Cpar'), '')
assert.equal(t.fcarry, MARK + 'Cpar')
assert.equal(feed('tial\x07body'), MARK + 'Cpartial\x07body')
assert.equal(t.phase, 'running')
// While running, a split marker is withheld until complete, output around it passes.
assert.equal(feed('a' + MARK + 'D0;'), 'a')
assert.equal(feed('/x\x07b'), MARK + 'D0;/x\x07')
assert.equal(t.phase, 'idle')
assert.equal(feed('b'), '')
// Empty input is safe.
assert.equal(feed(''), '')
console.log('PASS block echo filter: idle hiding, phase switches, split markers, ST, carry')

// Remote agent: wrapper echo and machine payloads stay out of the terminal.
const M8 = '\x1b]778;'
const ta = {phase: 'running', fcarry: '', agentRemote: {token: 'X', kind: 'data', raw: '', stage: 'echo'}}
const feedA = s => dec(filterBytes(ta, enc(s)))
assert.equal(feedA('root@host:~# /bin/sh -c \'wrapper\''), '')
assert.equal(feedA(M8 + 'X;begin\x07'), M8 + 'X;begin\x07')
assert.equal(ta.agentRemote.stage, 'data')
assert.equal(feedA('FLUXB64>aGk=<FLUXEND'), '')
assert.equal(ta.agentRemote.raw, 'FLUXB64>aGk=<FLUXEND')
assert.equal(feedA(M8 + 'X;0\x07'), M8 + 'X;0\x07')
assert.equal(ta.agentRemote.stage, 'done')
assert.equal(feedA('root@host:~# '), 'root@host:~# ')
// run kind: echo hidden, real output visible, fresh line before the marker.
const tr = {phase: 'running', fcarry: '', agentRemote: {token: 'Y', kind: 'run', raw: undefined, stage: 'echo'}}
const feedR = s => dec(filterBytes(tr, enc(s)))
assert.equal(feedR('echoed wrapper'), '')
assert.equal(feedR(M8 + 'Y;begin\x07'), '\n' + M8 + 'Y;begin\x07')
assert.equal(feedR('real output\n'), 'real output\n')
assert.equal(feedR(M8 + 'Y;3\x07'), M8 + 'Y;3\x07')
assert.equal(feedR('prompt'), 'prompt')
// Agent marker split across chunks is reassembled; payload captured raw.
const ts = {phase: 'running', fcarry: '', agentRemote: {token: 'Z', kind: 'data', raw: '', stage: 'echo'}}
assert.equal(dec(filterBytes(ts, enc('junk' + M8 + 'Z;beg'))), '')
assert.equal(dec(filterBytes(ts, enc('in\x07FLUXPWD>/x<FLUXEND' + M8 + 'Z;0\x07'))), M8 + 'Z;begin\x07' + M8 + 'Z;0\x07')
assert.equal(ts.agentRemote.raw, 'FLUXPWD>/x<FLUXEND')
console.log('PASS remote agent echo hiding and raw payload capture')

const echoBytes=enc('привет\r\n')
assert.equal(filterBytes({phase:'running',fcarry:''},echoBytes),echoBytes)
const splitEcho={phase:'running',fcarry:''}
assert.equal(dec(filterBytes(splitEcho,enc('abc\x1b'))),'abc')
assert.equal(dec(filterBytes(splitEcho,enc(']777;D0;/tmp\x07hidden'))),'\x1b]777;D0;/tmp\x07')
assert.equal(splitEcho.phase,'idle')
