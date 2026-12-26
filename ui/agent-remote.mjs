// Remote (SSH) agent tools for Flux.
//
// The agent normally works against the local zsh through OSC 777 shell
// integration. When ssh is the foreground process that integration never
// fires, so these tools reuse the same PTY session and the OSC 778 markers
// that remoteCommand() puts around `eval '<payload>'`:
//
//   command printf '\033]778;<token>;begin\007'; eval '<payload>'; command printf '\033]778;<token>;%s\007' "$?"
//
// The terminal text between the begin marker and the exit-code marker is the
// payload output. Machine-readable data is wrapped in plain-text sentinels and
// base64 (`FLUXB64>...<FLUXEND`) so echoed prompts, wrapping and anything else
// rendered around the data cannot corrupt it. `pwd` uses the same idea with
// plain text (`FLUXPWD>...<FLUXEND`).
//
// `send` is the UI's PTY writer: send('write', {id, text}).
//
// Public API:
//   attachAgentRemote(t)               - install the OSC 778 handler for a tab
//   abortRemote(t, reason)             - cancel a pending agent command
//   remoteExec(t, send, payload, ms)   - run a payload, resolve {out, code}
//   extractB64(out), extractText(out)  - decode sentinel-wrapped output
//   parseLs(text), remoteTarget(cwd, path) - parsing/path helpers
//   remotePwd(t, send)
//   remoteList(t, send, cwd, path)     -> {cwd, entries}
//   remoteRead(t, send, cwd, path, limit) -> {content, truncated, size}
//   remoteWrite(t, send, cwd, path, content) -> {ok, bytes}
//   remoteRun(t, send, cwd, cmd)       -> {out, code}

import {remoteCommand, readOutput} from './remote.mjs'

const NO_DATA = 'Нет данных от удалённой команды'
const PWD_CMD = "command printf 'FLUXPWD>'; command pwd; command printf '<FLUXEND'"
const LIST_CMD = "command printf 'FLUXB64>'; LC_ALL=C command ls -lA | command base64 | command tr -d '\\n'; command printf '<FLUXEND'"
const WRITE_LIMIT = 100000

// ---- Path rules -----------------------------------------------------------
//
// The remote shell's own cwd is not tracked directly: relative paths resolve
// against the last remotePwd() result. Paths starting with '/' or '~' are
// remote-absolute and are handed to the remote shell as they are. Tilde
// expansion does not happen inside single quotes, so quotePath() keeps a
// leading `~` / `~user` outside the quoted part.

function splitRoot(value) {
  if (value.startsWith('/')) return {root: '/', rest: value.replace(/^\/+/, '')}
  const tilde = /^(~[^/]*)(?:\/|$)/.exec(value)
  if (tilde) return {root: tilde[1], rest: value.slice(tilde[0].length)}
  return {root: '', rest: value}
}

// Lexically normalize '.'/'..' segments. A leading '/' is a hard root, a
// leading '~'/'~user' is kept and '..' is never folded past it (the shell
// resolves it later), other relative paths keep leading '..' segments.
function normalizePath(value) {
  const text = String(value ?? '')
  if (!text) return '.'
  const {root, rest} = splitRoot(text)
  const out = []
  for (const segment of rest.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (out.length && out[out.length - 1] !== '..') {
        out.pop()
        continue
      }
      if (!root || root.startsWith('~')) out.push('..')
      // '..' above '/' is '/'.
      continue
    }
    out.push(segment)
  }
  if (!root) return out.length ? out.join('/') : '.'
  if (root === '/') return '/' + out.join('/')
  return out.length ? root + '/' + out.join('/') : root
}

// Resolve any path (the caller's cwd plus a user path) to a single directory
// or file path string. Empty path means the cwd itself.
function resolvePath(cwd, path) {
  const raw = String(path ?? '')
  const base = normalizePath(cwd || '.')
  if (!raw) return base
  if (raw.startsWith('/') || raw.startsWith('~')) return normalizePath(raw)
  return normalizePath(base + '/' + raw)
}

// Path relative to `from`; both share the same root for our resolved paths.
function relativePath(from, to) {
  const a = pathParts(from)
  const b = pathParts(to)
  if (a.root !== b.root) return normalizePath(to)
  let common = 0
  while (common < a.segs.length && common < b.segs.length && a.segs[common] === b.segs[common]) common++
  const parts = []
  for (let i = common; i < a.segs.length; i++) parts.push('..')
  for (let i = common; i < b.segs.length; i++) parts.push(b.segs[i])
  return parts.length ? parts.join('/') : '.'
}

function pathParts(value) {
  const {root, rest} = splitRoot(normalizePath(value || '.'))
  return {root, segs: rest.split('/').filter(s => s && s !== '.')}
}

// Single-quote shell escaping, except for a leading tilde: `~/'dir with space'`
// lets the remote shell expand `~` while everything after it stays literal.
function shellQuote(value) {
  return "'" + String(value).replaceAll("'", "'\\''") + "'"
}

function quotePath(value) {
  const text = String(value ?? '')
  if (text.startsWith('~')) {
    const slash = text.indexOf('/')
    if (slash < 0) return text
    const head = text.slice(0, slash)
    const rest = text.slice(slash + 1)
    return head + '/' + shellQuote(rest)
  }
  return shellQuote(text)
}

function cdPrefix(cwd, target) {
  if (target.absolute) return ''
  return 'cd ' + quotePath(target.dir ?? cwd ?? '.') + ' && '
}

// Decompose a path into {dir, file, absolute}.
// - empty path: the cwd directory itself (file '.', list it with remoteList)
// - '/...' or '~...': remote-absolute, dir/file are lexical; cdPrefix() adds
//   no cd because the shell resolves the absolute path (and ~) itself
// - anything else: resolved against cwd and lexically normalized, then split
export function remoteTarget(cwd, path) {
  const raw = String(path ?? '')
  const base = normalizePath(cwd || '.')
  if (!raw) return {dir: base, file: '.', absolute: false}
  if (raw.startsWith('/') || raw.startsWith('~')) {
    const resolved = normalizePath(raw)
    const slash = resolved.lastIndexOf('/')
    if (slash < 0) return {dir: '.', file: resolved, absolute: true}
    if (slash === 0) return {dir: '/', file: resolved.slice(1), absolute: true}
    return {dir: resolved.slice(0, slash), file: resolved.slice(slash + 1), absolute: true}
  }
  const resolved = normalizePath(base + '/' + raw)
  const slash = resolved.lastIndexOf('/')
  if (slash < 0) return {dir: '.', file: resolved, absolute: false}
  if (slash === 0) return {dir: '/', file: resolved.slice(1), absolute: false}
  return {dir: resolved.slice(0, slash), file: resolved.slice(slash + 1), absolute: false}
}

// ---- Encoding and sentinel extraction --------------------------------------

function encodeB64(text) {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

function decodeB64(base64) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

// `FLUXB64>` ... `<FLUXEND`; terminal wraps and prompt/junk around the
// sentinels are ignored, all whitespace inside is removed before decoding.
export function extractB64(out) {
  const match = /FLUXB64>([\s\S]*?)<FLUXEND/.exec(String(out ?? ''))
  if (!match) throw new Error(NO_DATA)
  return decodeB64(match[1].replace(/\s+/g, ''))
}

// `FLUXPWD>` ... `<FLUXEND`; trimmed plain text.
export function extractText(out) {
  const match = /FLUXPWD>([\s\S]*?)<FLUXEND/.exec(String(out ?? ''))
  if (!match) throw new Error(NO_DATA)
  return match[1].trim()
}

// Parse `ls -lA` output (LC_ALL=C). Names keep spaces; symlink targets are
// dropped; '.'/'..' and the 'total N' line are skipped.
export function parseLs(text) {
  const entries = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || /^total \d+/.test(trimmed)) continue
    const parts = trimmed.split(/\s+/)
    if (parts.length < 9) continue
    const perms = parts[0]
    let name = parts.slice(8).join(' ')
    const arrow = name.indexOf(' -> ')
    if (arrow >= 0) name = name.slice(0, arrow)
    if (name === '.' || name === '..') continue
    entries.push({
      name,
      type: perms[0] === 'd' ? 'dir' : 'file',
      size: Number(parts[4]) || 0,
    })
  }
  return entries
}

// ---- OSC 778 transport -----------------------------------------------------

// Register the 778 handler for a tab. xterm runs OSC handlers newest-first, so
// call this after watchRemote(t): returning false here lets watchRemote handle
// 778 payloads that belong to a manual "Запустить" follow.
export function attachAgentRemote(t) {
  return t.term.parser.registerOscHandler(778, data => {
    if(t.interruptToken && data.startsWith(t.interruptToken+';') && /^\d{1,3}$/.test(data.split(';')[1])){
      t.interrupt=t.interruptToken=null
      t.onInterruptEnd?.()
      return true
    }
    const a = t.agentRemote
    if (!a || !data.startsWith(a.token + ';')) return false
    const action = data.slice(a.token.length + 1)
    if (action === 'begin' && !a.marker) {
      a.marker = t.term.registerMarker()
      a.start = Date.now()
    } else if (a.marker && /^\d{1,3}$/.test(action)) {
      // Data payloads are captured from the raw stream by the echo filter;
      // run output is read from the rendered buffer between the markers.
      const out = a.raw !== undefined ? a.raw : (a.marker.isDisposed ? '' : readOutput(t.term, a.marker))
      const code = Number(action)
      a.marker.dispose()
      clearTimeout(a.timer)
      t.agentRemote = null
      a.resolve({out, code})
    }
    return true
  })
}

export function abortRemote(t, reason) {
  const a = t.agentRemote
  if (!a) return
  clearTimeout(a.timer)
  if (a.marker) a.marker.dispose()
  t.agentRemote = null
  a.reject(new Error(reason ?? 'Удалённая команда прервана.'))
}

export function remoteExec(t, send, payload, timeoutMs = 300000, kind = 'run') {
  if (t.agentRemote) {
    return Promise.reject(new Error('Удалённый сеанс занят другой командой агента.'))
  }
  const {token, line} = remoteCommand(payload, true)
  return new Promise((resolve, reject) => {
    const state = {token, marker: null, start: Date.now(), resolve, reject, timer: null,
      kind, raw: kind === 'data' ? '' : undefined, stage: 'echo'}
    t.agentRemote = state
    state.timer = setTimeout(() => {
      if (t.agentRemote === state) {
        t.agentRemote = null
        state.marker?.dispose()
        if(t.agentRunning){
          t.agentAbort=true
          t.interrupt=t.running
          t.interruptToken=token
          t.error='Истекло время ожидания SSH.'
        }
        reject(new Error('Удалённая команда не ответила за ' + Math.round(timeoutMs / 1000) + ' с.'))
      }
    }, timeoutMs)
    let sent
    try {
      sent = send('write', {id: t.id, text: line + '\r'})
    } catch (e) {
      sent = Promise.reject(e)
    }
    Promise.resolve(sent).catch(e => {
      if (t.agentRemote === state) {
        t.agentRemote = null
        clearTimeout(state.timer)
        reject(e)
      }
    })
  })
}

// ---- High-level remote tools ----------------------------------------------

export async function remoteOS(t,send){
  const {out,code}=await remoteExec(t,send,"command printf 'FLUXPWD>'; command uname -s; command printf '<FLUXEND'",20000,'data')
  const os=extractText(out)
  if(code || !/^[a-zA-Z0-9._-]{1,64}$/.test(os))throw new Error('Не удалось определить ОС по SSH.')
  return os
}

export function scopedRemotePath(root,path){
  const full=resolvePath(root,path)
  if(!root.startsWith('/')||root==='/'||(!full.startsWith(root+'/')&&full!==root)||
    /[\x00-\x1f\x7f]/.test(full)||path.split('/').includes('..')||
    full.split('/').some(n=>/^(?:\.flux-backups|\.env.*|\.ssh|\.aws|\.gnupg|\.git|\.kube|\.netrc|\.npmrc|\..*_history|credentials|id_rsa|id_ed25519|.*\.(?:key|pem|p12))$/i.test(n)))
    throw new Error('Путь вне проекта или защищён.')
  return full
}

function protect(t,path,payload){
  if(!t.editorRoot&&!t.agentRoot)return payload
  const full=scopedRemotePath(t.editorRoot||t.agentRoot,path)
  let current=''
  const checks=full.split('/').filter(Boolean).map(part=>{
    current+='/'+part
    return 'test ! -L '+quotePath(current)
  })
  // Keep the final OSC marker even if a guard fails.
  return checks.join(' && ')+' && { '+payload+'; }'
}

export async function remotePwd(t, send) {
  const {out, code} = await remoteExec(t, send, (t.agentRunning || t.editorBusy) ? PWD_CMD.replace('pwd;', 'pwd -P;') : PWD_CMD, 20000, 'data')
  if (code !== 0) throw new Error('Не удалось определить удалённый каталог')
  return extractText(out)
}

export async function remoteList(t, send, cwd, path) {
  const dir = resolvePath(cwd, path)
  // For ls the target is the resolved directory itself (file '.'), so the
  // payload always cd's there, even for absolute or '~' input paths.
  const target = {dir, file: '.', absolute: false}
  // The editor must preserve exact names, including repeated spaces.
  const exact = `test -r . && test -x . && { printf 'FLUXB64>'; (
    n=0;
    for f in ./* ./.[!.]* ./..?*; do
      test ! -L "$f" || continue;
      if test -d "$f"; then k=d; elif test -f "$f"; then k=f; else continue; fi;
      printf '%s%s\\000' "$k" "\${f#./}";
      n=$((n+1)); test "$n" -lt 500 || break;
    done
  ) | base64; printf '<FLUXEND'; }`.replace(/\n\s*/g,' ')
  const payload = cdPrefix(cwd, target) + (t.editorBusy ? exact : LIST_CMD)
  const {out, code} = await remoteExec(t, send, protect(t,path,payload), 300000, 'data')
  const fail = () => new Error('Удалённый каталог недоступен: ' + out.trim().slice(0, 200))
  if (code !== 0) throw fail()
  let text
  try {
    text = extractB64(out)
  } catch {
    throw fail()
  }
  if(t.editorBusy){
    const entries=text.split('\0').filter(Boolean).map(row=>({name:row.slice(1),type:row[0]==='d'?'dir':'file'}))
    return {cwd:dir,entries}
  }
  const entries = parseLs(text)
  // The trailing `printf '<FLUXEND'` makes the eval status 0 even when ls
  // failed, so look for ls diagnostics in the terminal text. An empty listing
  // without an error line is a genuinely empty directory (ls prints "total 0"
  // there), while C-locale ls errors start every diagnostic line with "ls: ".
  if (!entries.length && (!text.trim() || /(?:^|\n)ls: /.test(out))) throw fail()
  return {cwd: dir, entries}
}

export async function remoteRead(t, send, cwd, path, limit = 30000) {
  const target = remoteTarget(cwd, path)
  const full = resolvePath(cwd, path)
  // Absolute/tilde paths are passed to the command directly (no cd); relative
  // paths cd into the target directory and read just the file's base name.
  const file = target.absolute ? full : target.file
  const payload =
    cdPrefix(cwd, target) +
    `command printf 'FLUXB64>'; command head -c ${limit + 1} ${quotePath(file)} | command base64 | command tr -d '\\n'; command printf '<FLUXEND'`
  const {out, code} = await remoteExec(t, send, protect(t,path,payload), 300000, 'data')
  const fail = () => new Error('Удалённый файл недоступен: ' + out.trim().slice(0, 200))
  if (code !== 0) throw fail()
  let decoded
  try {
    decoded = extractB64(out)
  } catch {
    throw fail()
  }
  // head fails (missing/unreadable file, directory) with an empty stdout and
  // an error line starting "head: ", while the trailing printf still yields
  // exit status 0. An empty file has no such line and reads as ''.
  if (!decoded && /(?:^|\n)head: /.test(out)) throw fail()
  const truncated = decoded.length > limit
  return {content: decoded.slice(0, limit), truncated, size: decoded.length}
}

export async function remoteWrite(t, send, cwd, path, content) {
  const text = String(content ?? '')
  if (text.length > WRITE_LIMIT) {
    throw new Error('Файл слишком большой для записи через SSH (лимит 100000 символов).')
  }
  const target = remoteTarget(cwd, path)
  const full = resolvePath(cwd, path)
  let prefix = ''
  let file
  if (target.absolute) {
    file = full
  } else {
    // Make missing parent directories in `cwd` itself: cd'ing into the
    // (possibly not yet existing) parent of the file would fail before the
    // mkdir -p in the payload could create it. The relative path is normalized
    // so `a/../b` becomes `b`.
    const base = normalizePath(cwd || '.')
    prefix = 'cd ' + quotePath(base) + ' && '
    file = relativePath(base, full)
  }
  const payload =
    prefix +
    `command mkdir -p -- "$(dirname -- ${quotePath(file)})" && command printf '%s' '${encodeB64(text)}' | { command base64 -d 2>/dev/null || command base64 -D; } > ${quotePath(file)} && command printf 'FLUXOK'`
  const {out, code} = await remoteExec(t, send, protect(t,path,payload), 300000, 'data')
  if (code !== 0 || !out.includes('FLUXOK')) {
    throw new Error('Не удалось записать удалённый файл: ' + out.trim().slice(0, 200))
  }
  return {ok: true, bytes: text.length}
}

export async function remoteRun(t, send, cwd, cmd) {
  const dir = String(cwd || '.')
  return remoteExec(t, send, 'cd ' + quotePath(dir) + ' && ' + String(cmd ?? ''))
}
