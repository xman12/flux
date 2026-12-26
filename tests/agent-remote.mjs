// Tests for the remote (SSH) agent tools.
//
// A small fake xterm-like terminal drives the real OSC 778 handler and the
// real remoteCommand() line; fake send() calls capture what would be typed
// into the PTY. The final section runs the generated payloads through real
// /bin/bash and /bin/sh and feeds the marker-delimited output back through
// the same handler, so quoting, base64 and path handling are checked for real.
import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {
  abortRemote, attachAgentRemote, extractB64, extractText, parseLs, remoteExec,
  remoteList, remotePwd, remoteRead, remoteRun, remoteTarget, remoteWrite,
} from '../ui/agent-remote.mjs'

// ---- Fake terminal and send() ---------------------------------------------

let lines = []
let wraps = []
let handler

const normal = {
  baseY: 0,
  get cursorY() { return lines.length - 1 },
  get cursorX() { return (lines.at(-1) || '').length },
  getLine(i) {
    if (i < 0 || i >= lines.length) return undefined
    const text = lines[i]
    return {isWrapped: Boolean(wraps[i]), translateToString: trim => trim ? text.trimEnd() : text}
  },
}

const term = {
  buffer: {normal},
  registerMarker() {
    const marker = {
      line: lines.length,
      isDisposed: false,
      dispose() { marker.isDisposed = true },
    }
    return marker
  },
  parser: {
    registerOscHandler(id, callback) {
      assert.equal(id, 778)
      handler = callback
      return {dispose() {}}
    },
  },
}

const t = {id: 42, term}
attachAgentRemote(t)
assert.equal(typeof handler, 'function', 'attachAgentRemote registers an OSC 778 handler')

function clearScreen() {
  lines = []
  wraps = []
}

// Output rendered between the begin and exit markers; marker.line was 0.
function setOutput(items) {
  clearScreen()
  const arr = Array.isArray(items) ? items : [items]
  for (const item of arr) {
    if (typeof item === 'string') {
      lines.push(item)
      wraps.push(false)
    } else {
      lines.push(item.text)
      wraps.push(Boolean(item.wrapped))
    }
  }
  // The echo filter captures data payloads from the raw stream; mirror that.
  const a = t.agentRemote
  if (a && a.raw !== undefined) a.raw = arr.map(i => typeof i === 'string' ? i : i.text).join('\n')
}

function beginRemote() {
  const token = t.agentRemote?.token
  assert.ok(token, 'expected a pending remote command')
  clearScreen()
  assert.equal(handler(token + ';begin'), true)
  return token
}

function finishRemote(code = 0) {
  const token = t.agentRemote?.token
  assert.ok(token, 'expected a pending remote command')
  assert.equal(handler(token + ';' + code), true)
}

function recorder(response = true) {
  const calls = []
  const send = (op, args) => {
    calls.push({op, args})
    return Promise.resolve(response)
  }
  send.calls = calls
  return send
}

// Drive the pending remoteExec started by `start`: begin marker, terminal
// output (already rendered payload text or wrapped base64 lines), exit marker.
async function drive(pending, {out = [], b64 = null, code = 0, junk = ''} = {}) {
  beginRemote()
  if (b64 !== null) setOutput(sentinelLines(b64, junk))
  else setOutput(out)
  finishRemote(code)
  return pending
}

// Base64 output as the terminal shows it: FLUXB64> + base64 wrapped over
// several terminal lines (continuations flagged isWrapped) + <FLUXEND.
function sentinelLines(b64, junk = '') {
  const chunk = 23
  const parts = []
  for (let i = 0; i < b64.length; i += chunk) parts.push(b64.slice(i, i + chunk))
  if (!parts.length) parts.push('')
  const items = [{text: 'FLUXB64>' + parts[0], wrapped: false}]
  for (let i = 1; i < parts.length; i++) items.push({text: parts[i], wrapped: true})
  items[items.length - 1].text += '<FLUXEND'
  if (junk) items.push({text: junk})
  return items
}

// Recover the payload that remoteCommand() wrapped in `eval '...'`.
function payloadOf(text) {
  let line = text.replace(/\r$/, '')
  const wrap = "/bin/sh -c '"
  if (line.startsWith(wrap)) {
    assert.ok(line.endsWith("'"), 'posix wrapper is closed')
    line = line.slice(wrap.length, -1).replaceAll("'\\''", "'")
  }
  const start = "; eval '"
  const end = "'; command printf '\\033]778;"
  const i = line.indexOf(start)
  const j = line.lastIndexOf(end)
  assert.ok(i >= 0 && j > i, 'remote command line has an eval payload: ' + JSON.stringify(text))
  return line.slice(i + start.length, j).replaceAll("'\\''", "'")
}

async function rejectsExact(promise, message) {
  await assert.rejects(promise, error => {
    assert.equal(error.message, message)
    return true
  })
}

async function rejectsPrefix(promise, prefix) {
  await assert.rejects(promise, error => {
    assert.ok(
      error.message.startsWith(prefix),
      'expected error starting with ' + JSON.stringify(prefix) + ', got ' + JSON.stringify(error.message),
    )
    return true
  })
}

function throwsExact(fn, message) {
  assert.throws(fn, error => {
    assert.equal(error.message, message)
    return true
  })
}

const NO_DATA = 'Нет данных от удалённой команды'
const LS_TEXT = [
  'total 32',
  'drwxr-xr-x  4 user  staff   128 Dec 25 12:00 .',
  'drwxr-xr-x  8 user  staff   256 Dec 25 12:00 ..',
  'drwxr-xr-x  2 user  staff    64 Dec 25 12:00 nested dir',
  '-rw-r--r--  1 user  staff  1234 Dec 25 12:00 read me.txt',
  'lrwxr-xr-x  1 user  staff    11 Dec 25 12:00 latest -> read me.txt',
  '-rw-r--r--  1 user  staff     0 Dec 25 12:00 empty.txt',
].join('\n')
const LS_ENTRIES = [
  {name: 'nested dir', type: 'dir', size: 64},
  {name: 'read me.txt', type: 'file', size: 1234},
  {name: 'latest', type: 'file', size: 11},
  {name: 'empty.txt', type: 'file', size: 0},
]

// ---- Remote transport (OSC 778 / remoteExec / abortRemote) -----------------

// 1. begin + exit markers resolve with the rendered output and exit code.
{
  const send = recorder()
  const pending = remoteExec(t, send, 'printf hello')
  assert.equal(send.calls.length, 1)
  assert.equal(send.calls[0].op, 'write')
  assert.equal(send.calls[0].args.id, t.id)
  assert.ok(send.calls[0].args.text.endsWith('\r'), 'the command line is submitted with Enter')
  assert.ok(send.calls[0].args.text.startsWith("/bin/sh -c '"), 'agent commands route through /bin/sh for non-POSIX login shells')
  assert.equal(payloadOf(send.calls[0].args.text), 'printf hello')
  const token = t.agentRemote.token
  assert.ok(send.calls[0].args.text.includes(']778;' + token + ';begin'), 'the line carries the begin marker for the state token')
  assert.equal(typeof t.agentRemote.start, 'number')

  clearScreen()
  assert.equal(handler(token + ';begin'), true)
  assert.ok(t.agentRemote.marker, 'begin registers a marker')
  setOutput(['hello', 'world'])
  assert.equal(handler(token + ';0'), true)
  assert.deepEqual(await pending, {out: 'hello\nworld', code: 0})
  assert.equal(t.agentRemote, null, 'resolved remoteExec clears the pending state')
  assert.equal(handler(token + ';0'), false, 'a duplicate exit marker is not consumed')
}

// Data payloads resolve from the raw capture, not the rendered buffer.
{
  const send = recorder()
  const pending = remoteExec(t, send, 'pwd', 50, 'data')
  const token = t.agentRemote.token
  assert.equal(t.agentRemote.stage, 'echo')
  assert.equal(t.agentRemote.raw, '')
  clearScreen()
  handler(token + ';begin')
  setOutput(['ignored rendered text'])
  t.agentRemote.raw = 'FLUXPWD>/root<FLUXEND'
  handler(token + ';0')
  assert.deepEqual(await pending, {out: 'FLUXPWD>/root<FLUXEND', code: 0})
}

// Non-zero exit code, duplicate begin and an exit marker before begin.
{
  const send = recorder()
  const pending = remoteExec(t, send, 'false')
  const token = beginRemote()
  assert.equal(handler(token + ';begin'), true, 'a repeated begin is consumed')
  const marker = t.agentRemote.marker
  assert.equal(handler(token + ';begin'), true)
  assert.equal(t.agentRemote.marker, marker, 'a repeated begin keeps the first marker')
  setOutput(['line one', 'line two'])
  finishRemote(7)
  assert.deepEqual(await pending, {out: 'line one\nline two', code: 7})
}
{
  const send = recorder()
  const pending = remoteExec(t, send, 'early exit')
  const token = t.agentRemote.token
  assert.equal(handler(token + ';3'), true, 'an exit marker before begin is consumed')
  assert.equal(t.agentRemote.marker, null)
  assert.ok(t.agentRemote, 'an exit marker before begin does not resolve the command')
  beginRemote()
  setOutput(['late output'])
  finishRemote(3)
  assert.deepEqual(await pending, {out: 'late output', code: 3})
}

// Dispatch: markers for another token return false and leave the command alone.
{
  const send = recorder()
  const pending = remoteExec(t, send, 'mine')
  const token = t.agentRemote.token
  assert.equal(handler('00000000;begin'), false)
  assert.equal(handler('00000000;0'), false)
  assert.equal(handler(''), false)
  assert.equal(handler('garbage'), false)
  assert.equal(handler(token.slice(0, -1) + ';begin'), false)
  assert.equal(t.agentRemote.marker, null, 'foreign markers do not create a marker')
  assert.ok(t.agentRemote, 'foreign markers do not consume the pending command')
  beginRemote()
  setOutput(['kept'])
  finishRemote(0)
  assert.deepEqual(await pending, {out: 'kept', code: 0})
}

// 3. Timeout rejects and clears pending state; a late exit marker is ignored.
{
  const send = recorder()
  const pending = remoteExec(t, send, 'slow', 25)
  const token = beginRemote()
  assert.ok(t.agentRemote.marker)
  await rejectsExact(pending, 'Удалённая команда не ответила за 0 с.')
  assert.equal(t.agentRemote, null, 'timeout clears the pending state')
  assert.equal(handler(token + ';0'), false, 'a late exit marker is ignored after timeout')
  assert.equal(send.calls.length, 1)
}

// 4. abortRemote rejects, clears state and disposes the marker; idle is a no-op.
{
  const send = recorder()
  const pending = remoteExec(t, send, 'abort me')
  const token = beginRemote()
  const marker = t.agentRemote.marker
  abortRemote(t, 'Агент остановлен.')
  await rejectsExact(pending, 'Агент остановлен.')
  assert.equal(t.agentRemote, null)
  assert.equal(marker.isDisposed, true, 'abortRemote disposes the marker')
  assert.equal(handler(token + ';0'), false, 'an aborted command no longer consumes markers')
  abortRemote(t, 'нечего отменять')
  assert.equal(t.agentRemote, null)
}
{
  const send = recorder()
  const pending = remoteExec(t, send, 'abort before begin')
  abortRemote(t)
  await rejectsExact(pending, 'Удалённая команда прервана.')
  assert.equal(t.agentRemote, null)
}

// 5. A second command while one is pending is rejected without sending anything.
{
  const send = recorder()
  const first = remoteExec(t, send, 'first')
  beginRemote()
  const busy = 'Удалённый сеанс занят другой командой агента.'
  await rejectsExact(remoteExec(t, send, 'second'), busy)
  await rejectsExact(remoteExec(t, send, 'third'), busy)
  assert.equal(send.calls.length, 1, 'busy calls do not send anything')
  setOutput(['first-out'])
  finishRemote(0)
  assert.deepEqual(await first, {out: 'first-out', code: 0})
  assert.equal(t.agentRemote, null)
  const next = remoteExec(t, send, 'next')
  beginRemote()
  setOutput(['next-out'])
  finishRemote(0)
  assert.deepEqual(await next, {out: 'next-out', code: 0})
  assert.equal(send.calls.length, 2)
}

// send() failures reject and release the pending state (async and sync).
{
  const failing = () => Promise.reject(new Error('канал закрыт'))
  await rejectsExact(remoteExec(t, failing, 'x', 60), 'канал закрыт')
  assert.equal(t.agentRemote, null)
  const throwing = () => { throw new Error('нет соединения') }
  await rejectsExact(remoteExec(t, throwing, 'x', 60), 'нет соединения')
  assert.equal(t.agentRemote, null)
}

console.log('PASS remote agent transport: OSC 778 markers, timeout, abort and busy handling')

// ---- Sentinels, ls parsing and path rules ----------------------------------

// 6. extractB64: prompt junk around the sentinels and whitespace/wraps inside.
{
  const sample = 'Привет, мир!\nстрока 2\t✓\n'
  const b64 = Buffer.from(sample, 'utf8').toString('base64')

  const junk = 'user@host:~$ some command\r\nFLUXB64>' + b64.slice(0, 12) + '\n' + b64.slice(12, 31) + '\r\n   ' + b64.slice(31) + '<FLUXEND\nuser@host:~$ '
  assert.equal(extractB64(junk), sample)

  // Terminal soft-wrap joins wrapped lines without a newline; both shapes work.
  assert.equal(extractB64('prefix\nFLUXB64>' + b64 + '<FLUXEND\nsuffix'), sample)
  assert.equal(extractB64('FLUXB64><FLUXEND'), '', 'empty payload decodes to an empty file')
  assert.equal(extractB64('FLUXB64>\n \t\n<FLUXEND'), '', 'whitespace-only payload is empty')

  throwsExact(() => extractB64('no sentinels here'), NO_DATA)
  throwsExact(() => extractB64('FLUXB64>abc'), NO_DATA)
  throwsExact(() => extractB64('FLUXB64></FLUXEND'), NO_DATA)
  throwsExact(() => extractB64(''), NO_DATA)
}

// 7. extractText: trimmed pwd between its own sentinels; junk around it ignored.
{
  assert.equal(extractText('welcome\nFLUXPWD>/home/user/my dir<FLUXEND\nuser@host:~$ '), '/home/user/my dir')
  assert.equal(extractText('FLUXPWD>  /tmp/x  <FLUXEND'), '/tmp/x')
  assert.equal(extractText('FLUXPWD>\n/srv/app\n<FLUXEND'), '/srv/app')
  throwsExact(() => extractText('FLUXPWD>/x'), NO_DATA)
  throwsExact(() => extractText('nothing'), NO_DATA)
  throwsExact(() => extractText(''), NO_DATA)
}

// 8. parseLs: dirs/files/sizes, symlink ' -> ', spaces in names, total/./.. skipped.
{
  assert.deepEqual(parseLs(LS_TEXT), LS_ENTRIES)
  assert.deepEqual(parseLs(LS_TEXT.replaceAll('\n', '\r\n')), LS_ENTRIES)
  assert.deepEqual(parseLs(''), [])
  assert.deepEqual(parseLs('total 0\n'), [])
  assert.deepEqual(parseLs([
    'total 8',
    'garbage',
    '-rw-r--r--  1 user staff 42', // too few columns
    'drwxr-xr-x  2 user  staff  64 Dec 25 12:00 only dir',
  ].join('\n')), [{name: 'only dir', type: 'dir', size: 64}])
}

// 9. remoteTarget: relative, '..', absolute, '~', empty and cwd='~'.
{
  assert.deepEqual(remoteTarget('/home/user', 'notes/todo.txt'), {dir: '/home/user/notes', file: 'todo.txt', absolute: false})
  assert.deepEqual(remoteTarget('/home/user', './a/./b.txt'), {dir: '/home/user/a', file: 'b.txt', absolute: false})
  assert.deepEqual(remoteTarget('/home/user', 'a/../b.txt'), {dir: '/home/user', file: 'b.txt', absolute: false})

  assert.deepEqual(remoteTarget('/home/user', '../shared/x.txt'), {dir: '/home/shared', file: 'x.txt', absolute: false})
  assert.deepEqual(remoteTarget('/home/user', '../../x.txt'), {dir: '/', file: 'x.txt', absolute: false})

  assert.deepEqual(remoteTarget('/home/user', '/etc/hosts'), {dir: '/etc', file: 'hosts', absolute: true})
  assert.deepEqual(remoteTarget('/home/user', '/hosts'), {dir: '/', file: 'hosts', absolute: true})

  assert.deepEqual(remoteTarget('/home/user', '~'), {dir: '.', file: '~', absolute: true})
  assert.deepEqual(remoteTarget('/home/user', '~/notes/a.txt'), {dir: '~/notes', file: 'a.txt', absolute: true})
  assert.deepEqual(remoteTarget('/home/user', '~bob/notes/a.txt'), {dir: '~bob/notes', file: 'a.txt', absolute: true})

  assert.deepEqual(remoteTarget('/home/user', ''), {dir: '/home/user', file: '.', absolute: false})
  assert.deepEqual(remoteTarget('/home/user/', ''), {dir: '/home/user', file: '.', absolute: false})

  assert.deepEqual(remoteTarget('~', 'a b/c.txt'), {dir: '~/a b', file: 'c.txt', absolute: false})
  assert.deepEqual(remoteTarget('~', '../x'), {dir: '~/..', file: 'x', absolute: false})
  assert.deepEqual(remoteTarget('~', '~/x'), {dir: '~', file: 'x', absolute: true})
}

console.log('PASS remote agent sentinels, ls parsing and path rules')

// ---- High-level tools with a mocked terminal --------------------------------

// remotePwd: plain pwd sentinels, 20s timeout, code checked before decoding.
{
  const send = recorder()
  const pending = remotePwd(t, send)
  assert.equal(payloadOf(send.calls[0].args.text), "command printf 'FLUXPWD>'; command pwd; command printf '<FLUXEND'")
  beginRemote()
  setOutput(['FLUXPWD>/home/user/proj<FLUXEND'])
  finishRemote(0)
  assert.equal(await pending, '/home/user/proj')
}
{
  const send = recorder()
  const pending = remotePwd(t, send)
  await rejectsExact(drive(pending, {out: ['FLUXPWD>/x<FLUXEND'], code: 1}), 'Не удалось определить удалённый каталог')
}
{
  const send = recorder()
  const pending = remotePwd(t, send)
  await rejectsExact(drive(pending, {out: ['no markers at all'], code: 0}), NO_DATA)
}

// remoteList: end-to-end with fake ls output, wrapped base64 and prompt junk.
{
  const send = recorder()
  const pending = remoteList(t, send, '/home/user', 'proj/sub dir')
  assert.equal(
    payloadOf(send.calls[0].args.text),
    "cd '/home/user/proj/sub dir' && command printf 'FLUXB64>'; LC_ALL=C command ls -lA | command base64 | command tr -d '\\n'; command printf '<FLUXEND'",
  )
  const result = await drive(pending, {b64: Buffer.from(LS_TEXT, 'utf8').toString('base64'), junk: 'user@host:~/proj$ '})
  assert.deepEqual(result, {cwd: '/home/user/proj/sub dir', entries: LS_ENTRIES})
}

// remoteList resolves the directory itself for '', '..', absolute and '~' paths
// and always cd's into it.
{
  const cases = [
    ['/home/user', '', '/home/user', "cd '/home/user' && "],
    ['/home/user/proj', '..', '/home/user', "cd '/home/user' && "],
    ['/home/user', '/etc', '/etc', "cd '/etc' && "],
    ['/home/user', '~', '~', 'cd ~ && '],
    ['/home/user', '~/my proj', '~/my proj', "cd ~/'my proj' && "],
  ]
  for (const [cwd, path, cwdOut, prefix] of cases) {
    const send = recorder()
    const pending = remoteList(t, send, cwd, path)
    const payload = payloadOf(send.calls[0].args.text)
    assert.ok(payload.startsWith(prefix), 'list payload starts with ' + JSON.stringify(prefix) + ', got ' + JSON.stringify(payload))
    const result = await drive(pending, {b64: Buffer.from(LS_TEXT, 'utf8').toString('base64')})
    assert.equal(result.cwd, cwdOut)
    assert.deepEqual(result.entries, LS_ENTRIES)
  }
}

// remoteList errors: non-zero code, cd failure (missing sentinel), ls failure
// interleaved between the sentinels, and ls diagnostics after the sentinels.
{
  const cases = [
    {out: ['bash: cd: nope: No such file or directory', 'FLUXB64><FLUXEND'], code: 1},
    {out: ['bash: cd: nope: No such file or directory'], code: 0},
    {out: ['FLUXB64>', 'ls: .: Permission denied', 'dG90YWwgMAo=', '<FLUXEND'], code: 0},
    {out: ['FLUXB64><FLUXEND', 'ls: cannot open directory: Permission denied'], code: 0},
    {out: ['FLUXB64><FLUXEND'], code: 0}, // empty listing with no total line is treated as failure
  ]
  for (const item of cases) {
    const send = recorder()
    const pending = remoteList(t, send, '/home/user', 'nope')
    await rejectsPrefix(drive(pending, item), 'Удалённый каталог недоступен: ')
  }
}

// A genuinely empty directory (ls prints "total 0") parses to no entries.
{
  const send = recorder()
  const pending = remoteList(t, send, '/home/user', 'empty')
  const result = await drive(pending, {b64: Buffer.from('total 0\n', 'utf8').toString('base64')})
  assert.deepEqual(result, {cwd: '/home/user/empty', entries: []})
}

// remoteRead: truncation flag, limit, relative/absolute/tilde payloads.
{
  const send = recorder()
  const pending = remoteRead(t, send, '/home/user/proj', 'notes.txt', 5)
  assert.equal(
    payloadOf(send.calls[0].args.text),
    "cd '/home/user/proj' && command printf 'FLUXB64>'; command head -c 6 'notes.txt' | command base64 | command tr -d '\\n'; command printf '<FLUXEND'",
  )
  const result = await drive(pending, {b64: Buffer.from('hello ', 'utf8').toString('base64')})
  assert.deepEqual(result, {content: 'hello', truncated: true, size: 6})
}
{
  const send = recorder()
  const pending = remoteRead(t, send, '/home/user/proj', 'small.txt')
  assert.ok(payloadOf(send.calls[0].args.text).includes('head -c 30001'), 'default limit reads limit+1 bytes')
  const result = await drive(pending, {b64: Buffer.from('abc', 'utf8').toString('base64')})
  assert.deepEqual(result, {content: 'abc', truncated: false, size: 3})
}
{
  // Relative paths cd into the target directory and read the base name.
  const send = recorder()
  const pending = remoteRead(t, send, '/home/user', 'src/a/b.txt')
  assert.equal(
    payloadOf(send.calls[0].args.text),
    "cd '/home/user/src/a' && command printf 'FLUXB64>'; command head -c 30001 'b.txt' | command base64 | command tr -d '\\n'; command printf '<FLUXEND'",
  )
  const result = await drive(pending, {b64: Buffer.from('nested', 'utf8').toString('base64')})
  assert.deepEqual(result, {content: 'nested', truncated: false, size: 6})
}
{
  // Absolute and '~' paths are passed through verbatim, without cd.
  const send = recorder()
  const pending = remoteRead(t, send, '/home/user', '/etc/hosts')
  assert.equal(
    payloadOf(send.calls[0].args.text),
    "command printf 'FLUXB64>'; command head -c 30001 '/etc/hosts' | command base64 | command tr -d '\\n'; command printf '<FLUXEND'",
  )
  const result = await drive(pending, {b64: Buffer.from('127.0.0.1 localhost\n', 'utf8').toString('base64')})
  assert.deepEqual(result, {content: '127.0.0.1 localhost\n', truncated: false, size: 20})
}
{
  const send = recorder()
  const pending = remoteRead(t, send, '/home/user', '~/notes/a file.txt', 5)
  assert.equal(
    payloadOf(send.calls[0].args.text),
    "command printf 'FLUXB64>'; command head -c 6 ~/'notes/a file.txt' | command base64 | command tr -d '\\n'; command printf '<FLUXEND'",
  )
  const result = await drive(pending, {b64: Buffer.from('tilde ', 'utf8').toString('base64')})
  assert.deepEqual(result, {content: 'tilde', truncated: true, size: 6})
}
{
  // UTF-8 round-trip; size is the decoded length, not the byte count.
  const text = 'Привет, мир!\nстрока 2\n'
  const send = recorder()
  const pending = remoteRead(t, send, '/home/user', 'ru.txt')
  const result = await drive(pending, {b64: Buffer.from(text, 'utf8').toString('base64')})
  assert.deepEqual(result, {content: text, truncated: false, size: text.length})
}
// remoteRead errors: non-zero code, cd failure (no sentinel), head diagnostics
// between or after the sentinels; a real empty file still reads as ''.
{
  const cases = [
    {out: ['FLUXB64>', 'head: notes.txt: No such file or directory', '<FLUXEND'], code: 0},
    {out: ['FLUXB64><FLUXEND', 'head: cannot open \'x\' for reading: No such file or directory'], code: 0},
    {out: ['bash: cd: missing: No such file or directory'], code: 0},
    {out: ['head: x: Permission denied', 'FLUXB64><FLUXEND'], code: 1},
  ]
  for (const item of cases) {
    const send = recorder()
    const pending = remoteRead(t, send, '/home/user', 'x')
    await rejectsPrefix(drive(pending, item), 'Удалённый файл недоступен: ')
  }
  const send = recorder()
  const pending = remoteRead(t, send, '/home/user', 'empty.txt')
  const result = await drive(pending, {b64: ''})
  assert.deepEqual(result, {content: '', truncated: false, size: 0})
}

// remoteWrite: payload shape, base64 of UTF-8 content, mkdir -p and FLUXOK.
{
  const content = "héllo 'мир'\nline2\n"
  const b64 = Buffer.from(content, 'utf8').toString('base64')
  const send = recorder()
  const pending = remoteWrite(t, send, '/home/user/proj', 'src/new file.txt', content)
  assert.equal(
    payloadOf(send.calls[0].args.text),
    `cd '/home/user/proj' && command mkdir -p -- "$(dirname -- 'src/new file.txt')" && command printf '%s' '${b64}' | { command base64 -d 2>/dev/null || command base64 -D; } > 'src/new file.txt' && command printf 'FLUXOK'`,
  )
  const payload = payloadOf(send.calls[0].args.text)
  for (const part of ['mkdir -p', b64, 'base64 -d', 'base64 -D', 'FLUXOK']) {
    assert.ok(payload.includes(part), 'write payload contains ' + JSON.stringify(part))
  }
  const result = await drive(pending, {out: ['FLUXOK']})
  assert.deepEqual(result, {ok: true, bytes: content.length})
}
{
  // Absolute paths: no cd, the full path is passed to mkdir/dirname and the
  // redirection (this is what the real-SSH agent test uses).
  const content = 'agent-ssh-created\n'
  const b64 = Buffer.from(content, 'utf8').toString('base64')
  const send = recorder()
  const pending = remoteWrite(t, send, '/home/user', '/tmp/agent dir/out.txt', content)
  assert.equal(
    payloadOf(send.calls[0].args.text),
    `command mkdir -p -- "$(dirname -- '/tmp/agent dir/out.txt')" && command printf '%s' '${b64}' | { command base64 -d 2>/dev/null || command base64 -D; } > '/tmp/agent dir/out.txt' && command printf 'FLUXOK'`,
  )
  assert.deepEqual(await drive(pending, {out: ['FLUXOK']}), {ok: true, bytes: content.length})
}
{
  // '~' paths keep tilde expansion working for dirname and the redirection.
  const b64 = Buffer.from('tilde', 'utf8').toString('base64')
  const send = recorder()
  const pending = remoteWrite(t, send, '/home/user', '~/notes/a file.txt', 'tilde')
  assert.equal(
    payloadOf(send.calls[0].args.text),
    `command mkdir -p -- "$(dirname -- ~/'notes/a file.txt')" && command printf '%s' '${b64}' | { command base64 -d 2>/dev/null || command base64 -D; } > ~/'notes/a file.txt' && command printf 'FLUXOK'`,
  )
  assert.deepEqual(await drive(pending, {out: ['FLUXOK']}), {ok: true, bytes: 5})
}
{
  // A relative '../' path is normalized relative to cwd before mkdir/dirname.
  const b64 = Buffer.from('up', 'utf8').toString('base64')
  const send = recorder()
  const pending = remoteWrite(t, send, '/home/user/proj', '../shared/x.txt', 'up')
  assert.equal(
    payloadOf(send.calls[0].args.text),
    `cd '/home/user/proj' && command mkdir -p -- "$(dirname -- '../shared/x.txt')" && command printf '%s' '${b64}' | { command base64 -d 2>/dev/null || command base64 -D; } > '../shared/x.txt' && command printf 'FLUXOK'`,
  )
  assert.deepEqual(await drive(pending, {out: ['FLUXOK']}), {ok: true, bytes: 2})
}
{
  // 'a/../b' normalizes to 'b' inside cwd.
  const send = recorder()
  const pending = remoteWrite(t, send, '/home/user', 'a/../b.txt', 'x')
  assert.ok(payloadOf(send.calls[0].args.text).includes(`mkdir -p -- "$(dirname -- 'b.txt')"`))
  assert.deepEqual(await drive(pending, {out: ['FLUXOK']}), {ok: true, bytes: 1})
}

// remoteWrite errors and the 100000-character limit.
{
  const send = recorder()
  const pending = remoteWrite(t, send, '/home/user', 'x.txt', 'data')
  await rejectsPrefix(drive(pending, {out: ['mkdir: Permission denied'], code: 1}), 'Не удалось записать удалённый файл: ')
  assert.equal(t.agentRemote, null)
}
{
  const send = recorder()
  const pending = remoteWrite(t, send, '/home/user', 'x.txt', 'data')
  await rejectsPrefix(drive(pending, {out: ['something else'], code: 0}), 'Не удалось записать удалённый файл: ')
}
{
  const send = recorder()
  await rejectsExact(
    remoteWrite(t, send, '/home/user', 'big.txt', 'x'.repeat(100001)),
    'Файл слишком большой для записи через SSH (лимит 100000 символов).',
  )
  assert.equal(send.calls.length, 0, 'an oversized write sends nothing')
  assert.equal(t.agentRemote, null)
}
{
  // 100000 characters is still allowed.
  const send = recorder()
  const content = 'a'.repeat(100000)
  const pending = remoteWrite(t, send, '/home/user', 'exact.txt', content)
  assert.ok(send.calls[0].args.text.length > 100000, 'the payload carries the base64 content')
  assert.deepEqual(await drive(pending, {out: ['FLUXOK']}), {ok: true, bytes: 100000})
}

// remoteRun: cd into the tracked cwd, then the command verbatim (no singleLine
// enforcement here); output and exit code come back verbatim.
{
  const send = recorder()
  const pending = remoteRun(t, send, '/home/user/proj', 'printf "agent-ssh-run\\n"')
  const payload = payloadOf(send.calls[0].args.text)
  assert.equal(payload, 'cd \'/home/user/proj\' && printf "agent-ssh-run\\n"')
  const result = await drive(pending, {out: ['agent-ssh-run']})
  assert.deepEqual(result, {out: 'agent-ssh-run', code: 0})
}
{
  // Single quotes in the command are re-quoted correctly for the eval wrapper.
  const send = recorder()
  const pending = remoteRun(t, send, '/home/user', "printf '%s' 'hi there'")
  assert.equal(payloadOf(send.calls[0].args.text), "cd '/home/user' && printf '%s' 'hi there'")
  assert.ok(send.calls[0].args.text.includes("'\\''hi there'\\''"), 'the single quotes are escaped in the sent line')
  assert.deepEqual(await drive(pending, {out: ['hi there']}), {out: 'hi there', code: 0})
}
{
  // '~' cwd is expanded by the shell (not single-quoted); a quote in cwd is escaped.
  const send = recorder()
  const pending = remoteRun(t, send, '~', 'pwd')
  assert.equal(payloadOf(send.calls[0].args.text), 'cd ~ && pwd')
  assert.deepEqual(await drive(pending, {out: ['/home/user']}), {out: '/home/user', code: 0})
  const send2 = recorder()
  const pending2 = remoteRun(t, send2, "/home/a'b", 'pwd')
  assert.equal(payloadOf(send2.calls[0].args.text), "cd '/home/a'\\''b' && pwd")
  assert.deepEqual(await drive(pending2, {out: ["/home/a'b"]}), {out: "/home/a'b", code: 0})
}
{
  // A non-zero exit code is returned as data, not thrown; multi-line commands
  // are passed through without a single-line check.
  const send = recorder()
  const pending = remoteRun(t, send, '/home/user', 'line1; line2')
  assert.equal(payloadOf(send.calls[0].args.text), "cd '/home/user' && line1; line2")
  assert.deepEqual(await drive(pending, {out: ['partial'], code: 3}), {out: 'partial', code: 3})
  const send2 = recorder()
  const pending2 = remoteRun(t, send2, '/home/user', 'echo one\necho two')
  assert.equal(payloadOf(send2.calls[0].args.text), "cd '/home/user' && echo one\necho two")
  assert.deepEqual(await drive(pending2, {out: ['one', 'two']}), {out: 'one\ntwo', code: 0})
}

console.log('PASS remote agent pwd, list, read, write and run payloads')

// ---- Real shells ------------------------------------------------------------
//
// Each command line is executed by a real non-interactive shell; the OSC 778
// markers it prints are fed back through the terminal handler exactly like the
// PTY would. This validates quoting, base64, dirname, ls and tilde handling in
// /bin/bash and /bin/sh (the remote shells the SSH agent supports).

const shells = ['/bin/bash', '/bin/sh'].filter(shell => existsSync(shell))
if (shells.length) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'flux-agent-remote-')))
  const home = join(root, 'home')
  const listDir = join(root, 'list-dir')
  const emptyDir = join(root, 'empty-dir')
  const lockedDir = join(root, 'locked-dir')
  mkdirSync(home)
  mkdirSync(join(listDir, 'nested dir'), {recursive: true})
  writeFileSync(join(listDir, 'read me.txt'), '12345')
  writeFileSync(join(listDir, 'empty.txt'), '')
  writeFileSync(join(listDir, '.hidden'), 'h')
  symlinkSync('read me.txt', join(listDir, 'latest'))
  mkdirSync(emptyDir)
  mkdirSync(lockedDir)
  writeFileSync(join(lockedDir, 'secret.txt'), 'x')
  writeFileSync(join(root, 'blocker'), 'not a directory')

  // Fake send() that runs the remoteCommand() line in `shell` and replays the
  // real marker output through the OSC handler.
  const realSend = (shell) => (op, {text}) => {
    assert.equal(op, 'write')
    const line = String(text).replace(/\r$/, '')
    const result = spawnSync(shell, ['-c', line], {
      cwd: root,
      env: {...process.env, HOME: home, PWD: root},
      encoding: 'utf8',
      timeout: 15000,
    })
    assert.equal(result.error, undefined, shell + ' could not run the payload: ' + result.error)
    const stdout = result.stdout || ''
    const stderr = result.stderr || ''
    const token = t.agentRemote?.token
    assert.ok(token, 'real send requires a pending remote command')
    const begin = '\x1b]778;' + token + ';begin\x07'
    const end = new RegExp('\\x1b\\]778;' + token + ';(\\d{1,3})\\x07').exec(stdout)
    assert.ok(stdout.includes(begin), shell + ' did not print the begin marker: ' + JSON.stringify(stdout.slice(0, 200)))
    assert.ok(end, shell + ' did not print the exit marker: ' + JSON.stringify(stdout.slice(-200)))
    const body = stdout.slice(stdout.indexOf(begin) + begin.length, end.index)
    // Diagnostics go to stderr on a separate stream here; keep them in the
    // terminal text so error detection sees them (a PTY interleaves them).
    const rendered = (body + (stderr ? '\n' + stderr : '')).replace(/\r/g, '')
    clearScreen()
    assert.equal(handler(token + ';begin'), true)
    lines = rendered ? rendered.split('\n') : []
    if (lines.length && lines[lines.length - 1] === '') lines.pop()
    wraps = lines.map(() => false)
    if (t.agentRemote && t.agentRemote.raw !== undefined) t.agentRemote.raw = rendered
    assert.equal(handler(token + ';' + end[1]), true)
    return Promise.resolve(true)
  }

  try {
    for (const shell of shells) {
      const send = realSend(shell)

      // pwd
      assert.equal(await remotePwd(t, send), root, shell + ': remotePwd')

      // Relative write creates missing parents; read round-trips UTF-8 and quotes.
      const text = "Привет, 'мир'!\nline2\n"
      const rel = "proj/a b/c'd.txt"
      assert.deepEqual(await remoteWrite(t, send, root, rel, text), {ok: true, bytes: text.length}, shell + ': write relative')
      assert.equal(readFileSync(join(root, 'proj', 'a b', "c'd.txt"), 'utf8'), text, shell + ': file content')
      assert.deepEqual(await remoteRead(t, send, root, rel), {content: text, truncated: false, size: text.length}, shell + ': read relative')

      // Truncation reads limit+1 bytes and flags truncation.
      assert.deepEqual(await remoteWrite(t, send, root, 'plain.txt', 'hello world'), {ok: true, bytes: 11})
      assert.deepEqual(await remoteRead(t, send, root, 'plain.txt', 5), {content: 'hello', truncated: true, size: 6}, shell + ': read truncation')
      assert.deepEqual(await remoteRead(t, send, root, 'plain.txt'), {content: 'hello world', truncated: false, size: 11}, shell + ': read full')

      // Absolute paths are not cd'd into; the shell gets the full path.
      const absolute = join(root, 'abs dir', 'x y.txt')
      assert.deepEqual(await remoteWrite(t, send, root, absolute, 'absolute'), {ok: true, bytes: 8}, shell + ': write absolute')
      assert.equal(readFileSync(absolute, 'utf8'), 'absolute')
      assert.deepEqual(await remoteRead(t, send, root, absolute), {content: 'absolute', truncated: false, size: 8}, shell + ': read absolute')

      // '~' is expanded by the remote shell (HOME points at the fixture home).
      const tilde = '~/tilde dir/f.txt'
      assert.deepEqual(await remoteWrite(t, send, root, tilde, 'tilde'), {ok: true, bytes: 5}, shell + ': write tilde')
      assert.equal(readFileSync(join(home, 'tilde dir', 'f.txt'), 'utf8'), 'tilde')
      assert.deepEqual(await remoteRead(t, send, root, tilde), {content: 'tilde', truncated: false, size: 5}, shell + ': read tilde')

      // List: relative, empty path, absolute path, readdir order-independent.
      const listed = await remoteList(t, send, root, 'list-dir')
      assert.equal(listed.cwd, listDir, shell + ': list cwd')
      const byName = Object.fromEntries(listed.entries.map(entry => [entry.name, entry]))
      assert.deepEqual(
        Object.keys(byName).sort(),
        ['.hidden', 'empty.txt', 'latest', 'nested dir', 'read me.txt'].sort(),
        shell + ': list names',
      )
      assert.equal(byName['nested dir'].type, 'dir')
      assert.equal(byName['read me.txt'].type, 'file')
      assert.equal(byName['read me.txt'].size, 5)
      assert.equal(byName['empty.txt'].type, 'file')
      assert.equal(byName['empty.txt'].size, 0)
      assert.equal(byName['.hidden'].type, 'file')
      assert.equal(byName['latest'].type, 'file')

      const rootList = await remoteList(t, send, root, '')
      assert.equal(rootList.cwd, root, shell + ': list empty path cwd')
      assert.ok(rootList.entries.some(entry => entry.name === 'list-dir' && entry.type === 'dir'), shell + ': list empty path entries')
      assert.deepEqual((await remoteList(t, send, root, listDir)).entries, listed.entries, shell + ': list absolute')
      assert.deepEqual((await remoteList(t, send, root, '~/tilde dir')).entries.map(entry => entry.name), ['f.txt'], shell + ': list tilde')
      assert.deepEqual(await remoteList(t, send, root, 'empty-dir'), {cwd: emptyDir, entries: []}, shell + ': list empty directory')

      // Run: cwd is entered first, output and code come back verbatim.
      assert.deepEqual(await remoteRun(t, send, listDir, 'pwd'), {out: listDir, code: 0}, shell + ': run pwd')
      assert.deepEqual(await remoteRun(t, send, '~', 'pwd'), {out: home, code: 0}, shell + ': run tilde cwd')
      assert.deepEqual(await remoteRun(t, send, root, 'printf ok; (exit 7)'), {out: 'ok', code: 7}, shell + ': run exit code')
      assert.deepEqual(await remoteRun(t, send, root, "printf '%s' 'hi there'"), {out: 'hi there', code: 0}, shell + ': run quotes')

      // Errors: missing directories/files, unreadable directory, failed write.
      await rejectsPrefix(remoteList(t, send, root, 'missing-dir'), 'Удалённый каталог недоступен: ')
      await rejectsPrefix(remoteList(t, send, root, join(root, 'missing-dir')), 'Удалённый каталог недоступен: ')
      await rejectsPrefix(remoteRead(t, send, root, 'missing-dir/file.txt'), 'Удалённый файл недоступен: ')
      await rejectsPrefix(remoteRead(t, send, root, join(root, 'missing.txt')), 'Удалённый файл недоступен: ')
      await rejectsPrefix(remoteRead(t, send, root, 'plain.txt/more'), 'Удалённый файл недоступен: ')
      await rejectsPrefix(remoteWrite(t, send, root, 'blocker/child.txt', 'x'), 'Не удалось записать удалённый файл: ')
      if (typeof process.getuid === 'function' && process.getuid() !== 0) {
        // cd works (execute bit) but ls cannot read the directory.
        chmodSync(lockedDir, 0o100)
        try {
          await rejectsPrefix(remoteList(t, send, root, 'locked-dir'), 'Удалённый каталог недоступен: ')
        } finally {
          chmodSync(lockedDir, 0o700)
        }
      }
    }
  } finally {
    try { chmodSync(lockedDir, 0o700) } catch {}
    rmSync(root, {recursive: true, force: true})
  }
  console.log('PASS remote agent real shell round-trips with ' + shells.join(' and '))
}

console.log('PASS remote agent tools: exec, timeout, abort, busy, sentinels, parseLs, paths, pwd, list, read, write, run' + (shells.length ? ' and real shell' : ''))
