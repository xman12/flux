// tests/highlight.mjs — contract tests for ui/shell-highlight.mjs.
// Run with: node tests/highlight.mjs
import {strict as assert} from 'node:assert'
import {highlightShell} from '../ui/shell-highlight.mjs'

const S = (cls, text) => `<span class="${cls}">${text}</span>`
let checks = 0

// The only tags the highlighter may emit are its own spans; everything else in
// the output must be escaped input text. `checkText` strips those spans and
// verifies that (a) no raw <, >, " or & leaked, and (b) decoding the entities
// reproduces the input exactly — including whitespace and newlines.
const decode = s => s.replace(/&(lt|gt|amp|quot);/g, (_, e) => ({lt: '<', gt: '>', amp: '&', quot: '"'}[e]))
const bare = html => html.replace(/<\/?span[^>]*>/g, '')
function checkText(input, html, label) {
  const plain = bare(html)
  assert.ok(!/[<>"]/.test(plain), `raw <, > or " left unescaped for ${label}: ${plain}`)
  assert.ok(!/&(?!(?:amp|lt|gt|quot);)/.test(plain), `raw & left unescaped for ${label}: ${plain}`)
  assert.equal(decode(plain), input, `text changed for ${label}`)
  checks++
}
function eq(input, expected, label = JSON.stringify(input)) {
  const actual = highlightShell(input)
  assert.equal(actual, expected, `${label}\n  expected: ${expected}\n  actual:   ${actual}`)
  checkText(input, actual, label)
  checks++
}
function ok(cond, message) { assert.ok(cond, message); checks++ }

// --- empty and whitespace-only input ----------------------------------------
eq('', '')
eq('   ', '   ')
eq('  \t ', '  \t ')
eq('\n\n', '\n\n')

// --- simple command, flags, path --------------------------------------------
eq('ls -la /tmp', `${S('sh-cmd', 'ls')} ${S('sh-flag', '-la')} ${S('sh-path', '/tmp')}`)
eq('ls --color=auto -la', `${S('sh-cmd', 'ls')} ${S('sh-flag', '--color=auto')} ${S('sh-flag', '-la')}`)
eq('git commit -m "msg" --color=auto', `${S('sh-cmd', 'git')} commit ${S('sh-flag', '-m')} ${S('sh-str', '&quot;msg&quot;')} ${S('sh-flag', '--color=auto')}`)

// --- single and double quoted strings (quotes included, HTML-escaped) --------
eq('echo "hello world" \'single quoted\'', `${S('sh-cmd', 'echo')} ${S('sh-str', '&quot;hello world&quot;')} ${S('sh-str', "'single quoted'")}`)
eq("echo '$HOME'", `${S('sh-cmd', 'echo')} ${S('sh-str', "'$HOME'")}`)
eq("echo 'a < b & \"c\"'", `${S('sh-cmd', 'echo')} ${S('sh-str', "'a &lt; b &amp; &quot;c&quot;'")}`)

// --- variables inside double quotes; escaped dollar stays literal -----------
eq('echo "hi $NAME and ${USER}!"', `${S('sh-cmd', 'echo')} <span class="sh-str">&quot;hi ${S('sh-var', '$NAME')} and ${S('sh-var', '${USER}')}!&quot;</span>`)
eq('echo "$(date)"', `${S('sh-cmd', 'echo')} <span class="sh-str">&quot;${S('sh-var', '$(date)')}&quot;</span>`)
eq('echo "\\$HOME"', `${S('sh-cmd', 'echo')} ${S('sh-str', '&quot;\\$HOME&quot;')}`)

// --- $VAR, ${VAR}, $(cmd), nested balanced parens, specials, backticks ------
eq('echo $VAR ${VAR} $(cmd)', `${S('sh-cmd', 'echo')} ${S('sh-var', '$VAR')} ${S('sh-var', '${VAR}')} ${S('sh-var', '$(cmd)')}`)
eq('echo $(echo $(date))', `${S('sh-cmd', 'echo')} ${S('sh-var', '$(echo $(date))')}`)
eq('echo $( (echo hi) )', `${S('sh-cmd', 'echo')} ${S('sh-var', '$( (echo hi) )')}`)
eq('echo $(echo ")")', `${S('sh-cmd', 'echo')} ${S('sh-var', '$(echo &quot;)&quot;)')}`)
eq('echo ${A:-${B}}', `${S('sh-cmd', 'echo')} ${S('sh-var', '${A:-${B}}')}`)
eq('echo $? $$ $! $0 $9', `${S('sh-cmd', 'echo')} ${S('sh-var', '$?')} ${S('sh-var', '$$')} ${S('sh-var', '$!')} ${S('sh-var', '$0')} ${S('sh-var', '$9')}`)
eq('echo `date`', `${S('sh-cmd', 'echo')} ${S('sh-var', '`date`')}`)

// --- pipes, &&, ||, ;, &, subshell ------------------------------------------
eq('ls | grep foo && echo ok; pwd', `${S('sh-cmd', 'ls')} ${S('sh-op', '|')} ${S('sh-cmd', 'grep')} foo ${S('sh-op', '&amp;&amp;')} ${S('sh-cmd', 'echo')} ok${S('sh-op', ';')} ${S('sh-cmd', 'pwd')}`)
eq('ls || true', `${S('sh-cmd', 'ls')} ${S('sh-op', '||')} ${S('sh-cmd', 'true')}`)
eq('sleep 1 & echo done', `${S('sh-cmd', 'sleep')} ${S('sh-num', '1')} ${S('sh-op', '&amp;')} ${S('sh-cmd', 'echo')} done`)
eq('(cd /tmp && ls)', `${S('sh-op', '(')}${S('sh-cmd', 'cd')} ${S('sh-path', '/tmp')} ${S('sh-op', '&amp;&amp;')} ${S('sh-cmd', 'ls')}${S('sh-op', ')')}`)

// --- redirections: > >> < 2> 2>&1 <<< &>; targets are not commands ----------
eq('echo hi > /tmp/a >> /tmp/b 2>&1', `${S('sh-cmd', 'echo')} hi ${S('sh-op', '&gt;')} ${S('sh-path', '/tmp/a')} ${S('sh-op', '&gt;&gt;')} ${S('sh-path', '/tmp/b')} ${S('sh-op', '2&gt;&amp;1')}`)
eq('ls 2>/dev/null', `${S('sh-cmd', 'ls')} ${S('sh-op', '2&gt;')}${S('sh-path', '/dev/null')}`)
eq('cat < /etc/hosts', `${S('sh-cmd', 'cat')} ${S('sh-op', '&lt;')} ${S('sh-path', '/etc/hosts')}`)
eq('echo x 2>&1 > out', `${S('sh-cmd', 'echo')} x ${S('sh-op', '2&gt;&amp;1')} ${S('sh-op', '&gt;')} out`)
eq('cmd &> /tmp/log', `${S('sh-cmd', 'cmd')} ${S('sh-op', '&amp;&gt;')} ${S('sh-path', '/tmp/log')}`)
eq('sort <<< "a b"', `${S('sh-cmd', 'sort')} ${S('sh-op', '&lt;&lt;&lt;')} ${S('sh-str', '&quot;a b&quot;')}`)
eq('> out.txt echo hi', `${S('sh-op', '&gt;')} out.txt ${S('sh-cmd', 'echo')} hi`)

// --- comments: '#' only at a word start; never inside quotes ----------------
eq('echo hi # trailing comment', `${S('sh-cmd', 'echo')} hi ${S('sh-comment', '# trailing comment')}`)
eq('echo foo#bar', `${S('sh-cmd', 'echo')} foo#bar`)
eq('# only a comment', `${S('sh-comment', '# only a comment')}`)
eq('echo hi; # after semi', `${S('sh-cmd', 'echo')} hi${S('sh-op', ';')} ${S('sh-comment', '# after semi')}`)
eq('echo "# not a comment"', `${S('sh-cmd', 'echo')} ${S('sh-str', '&quot;# not a comment&quot;')}`)
eq('ls # note\npwd', `${S('sh-cmd', 'ls')} ${S('sh-comment', '# note')}\n${S('sh-cmd', 'pwd')}`)
// '#' joined to a substitution or string is still part of that word.
eq('echo $(date)#suffix', `${S('sh-cmd', 'echo')} ${S('sh-var', '$(date)')}#suffix`)
eq('echo "hi"#tag', `${S('sh-cmd', 'echo')} ${S('sh-str', '&quot;hi&quot;')}#tag`)
eq('(echo hi)# tail', `${S('sh-op', '(')}${S('sh-cmd', 'echo')} hi${S('sh-op', ')')}${S('sh-comment', '# tail')}`)

// --- keywords: for/in/do/done, if/then/fi, case/esac, time, function --------
eq('for f in *.txt; do echo "$f"; done', `${S('sh-kw', 'for')} f ${S('sh-kw', 'in')} *.txt${S('sh-op', ';')} ${S('sh-kw', 'do')} ${S('sh-cmd', 'echo')} <span class="sh-str">&quot;${S('sh-var', '$f')}&quot;</span>${S('sh-op', ';')} ${S('sh-kw', 'done')}`)
eq('if [ -f /tmp/x ]; then echo yes; fi', `${S('sh-kw', 'if')} ${S('sh-cmd', '[')} ${S('sh-flag', '-f')} ${S('sh-path', '/tmp/x')} ]${S('sh-op', ';')} ${S('sh-kw', 'then')} ${S('sh-cmd', 'echo')} yes${S('sh-op', ';')} ${S('sh-kw', 'fi')}`)
eq('while true; do echo x; done', `${S('sh-kw', 'while')} ${S('sh-cmd', 'true')}${S('sh-op', ';')} ${S('sh-kw', 'do')} ${S('sh-cmd', 'echo')} x${S('sh-op', ';')} ${S('sh-kw', 'done')}`)
eq('case $x in a|b) echo hi;; esac', `${S('sh-kw', 'case')} ${S('sh-var', '$x')} ${S('sh-kw', 'in')} a${S('sh-op', '|')}b${S('sh-op', ')')} ${S('sh-cmd', 'echo')} hi${S('sh-op', ';;')} ${S('sh-kw', 'esac')}`)
eq('time ls', `${S('sh-kw', 'time')} ${S('sh-cmd', 'ls')}`)
eq('function foo { echo done; }', `${S('sh-kw', 'function')} ${S('sh-cmd', 'foo')} { ${S('sh-cmd', 'echo')} done${S('sh-op', ';')} }`)
// Keywords are contextual: the same words are plain arguments elsewhere.
eq('echo done', `${S('sh-cmd', 'echo')} done`)
eq('grep in file', `${S('sh-cmd', 'grep')} in file`)
eq('echo for if time esac', `${S('sh-cmd', 'echo')} for if time esac`)

// --- multi-line input: newlines are preserved verbatim ----------------------
eq('ls -la\ncd /tmp\n# note\necho done', `${S('sh-cmd', 'ls')} ${S('sh-flag', '-la')}\n${S('sh-cmd', 'cd')} ${S('sh-path', '/tmp')}\n${S('sh-comment', '# note')}\n${S('sh-cmd', 'echo')} done`)
eq('for f in *.txt; do\n  echo "$f"\ndone', `${S('sh-kw', 'for')} f ${S('sh-kw', 'in')} *.txt${S('sh-op', ';')} ${S('sh-kw', 'do')}\n  ${S('sh-cmd', 'echo')} <span class="sh-str">&quot;${S('sh-var', '$f')}&quot;</span>\n${S('sh-kw', 'done')}`)
eq('case $x in\n  a|b) echo hi ;;\nesac', `${S('sh-kw', 'case')} ${S('sh-var', '$x')} ${S('sh-kw', 'in')}\n  a${S('sh-op', '|')}b${S('sh-op', ')')} ${S('sh-cmd', 'echo')} hi ${S('sh-op', ';;')}\n${S('sh-kw', 'esac')}`)
for (const input of ['ls -la\ncd /tmp\n# note\necho done', 'for f in *.txt; do\n  echo "$f"\ndone', 'a\n\nb\n', 'echo "x"\n\npwd']) {
  const out = highlightShell(input)
  assert.equal((out.match(/\n/g) || []).length, (input.match(/\n/g) || []).length, `newline count changed for ${JSON.stringify(input)}`)
  checkText(input, out, JSON.stringify(input))
}

// --- assignments: VAR is sh-var, = is sh-op, value plain or string ----------
eq('FOO=bar', `${S('sh-var', 'FOO')}${S('sh-op', '=')}bar`)
eq('FOO="a b"', `${S('sh-var', 'FOO')}${S('sh-op', '=')}${S('sh-str', '&quot;a b&quot;')}`)
eq('FOO=$BAR', `${S('sh-var', 'FOO')}${S('sh-op', '=')}${S('sh-var', '$BAR')}`)
eq('FOO=bar ls -la', `${S('sh-var', 'FOO')}${S('sh-op', '=')}bar ${S('sh-cmd', 'ls')} ${S('sh-flag', '-la')}`)
eq('export FOO=bar', `${S('sh-cmd', 'export')} ${S('sh-var', 'FOO')}${S('sh-op', '=')}bar`)
eq('A=1 B=2 ls', `${S('sh-var', 'A')}${S('sh-op', '=')}1 ${S('sh-var', 'B')}${S('sh-op', '=')}2 ${S('sh-cmd', 'ls')}`)
eq('echo a = b', `${S('sh-cmd', 'echo')} a = b`)

// --- prefix commands: the following command is sh-cmd, not an argument ------
eq('sudo ls -la', `${S('sh-cmd', 'sudo')} ${S('sh-cmd', 'ls')} ${S('sh-flag', '-la')}`)
eq('sudo -u root ls -la', `${S('sh-cmd', 'sudo')} ${S('sh-flag', '-u')} root ${S('sh-cmd', 'ls')} ${S('sh-flag', '-la')}`)
eq('env FOO=bar ls', `${S('sh-cmd', 'env')} ${S('sh-var', 'FOO')}${S('sh-op', '=')}bar ${S('sh-cmd', 'ls')}`)
eq('xargs -I {} grep foo', `${S('sh-cmd', 'xargs')} ${S('sh-flag', '-I')} {} ${S('sh-cmd', 'grep')} foo`)
eq('nice -n 10 ls', `${S('sh-cmd', 'nice')} ${S('sh-flag', '-n')} ${S('sh-num', '10')} ${S('sh-cmd', 'ls')}`)
eq('time -p ls', `${S('sh-kw', 'time')} ${S('sh-flag', '-p')} ${S('sh-cmd', 'ls')}`)

// --- unterminated quotes: rest of the line is a string; next line recovers --
eq('echo "oops', `${S('sh-cmd', 'echo')} ${S('sh-str', '&quot;oops')}`)
eq("echo 'oops", `${S('sh-cmd', 'echo')} ${S('sh-str', "'oops")}`)
eq('echo "unterminated\nls', `${S('sh-cmd', 'echo')} ${S('sh-str', '&quot;unterminated')}\n${S('sh-cmd', 'ls')}`)
eq("echo 'oops\nls", `${S('sh-cmd', 'echo')} ${S('sh-str', "'oops")}\n${S('sh-cmd', 'ls')}`)
eq('echo "a $VAR', `${S('sh-cmd', 'echo')} <span class="sh-str">&quot;a ${S('sh-var', '$VAR')}</span>`)

// --- paths, numbers, and paths in command position --------------------------
eq('cd ~/dir && cat ./file.txt 42 /etc/hosts', `${S('sh-cmd', 'cd')} ${S('sh-path', '~/dir')} ${S('sh-op', '&amp;&amp;')} ${S('sh-cmd', 'cat')} ${S('sh-path', './file.txt')} ${S('sh-num', '42')} ${S('sh-path', '/etc/hosts')}`)
eq('./script.sh --verbose', `${S('sh-cmd', './script.sh')} ${S('sh-flag', '--verbose')}`)
eq('chmod 644 file', `${S('sh-cmd', 'chmod')} ${S('sh-num', '644')} file`)

// --- HTML escaping and injection safety -------------------------------------
eq('echo a & b', `${S('sh-cmd', 'echo')} a ${S('sh-op', '&amp;')} ${S('sh-cmd', 'b')}`)
const xss = '<script>alert(1)</script>'
const xssOut = highlightShell(xss)
ok(!xssOut.includes('<script'), 'output must not contain a literal <script tag')
ok(!xssOut.includes('</script>'), 'output must not contain a literal </script> tag')
ok(!/<(?!\/?span\b)/i.test(xssOut), 'output must contain only the highlighter span tags')
assert.equal(bare(xssOut), '&lt;script&gt;alert(1)&lt;/script&gt;', 'angle brackets must be HTML-escaped')
checkText(xss, xssOut, JSON.stringify(xss))
for (const payload of ['"><img src=x onerror=alert(1)>', '</span><script>alert(1)</script>', '<svg/onload=alert(1)>', '& < > " \'']) {
  const out = highlightShell(payload)
  ok(!/<(?!\/?span\b)/i.test(out), `unexpected tag in output for ${JSON.stringify(payload)}`)
  checkText(payload, out, JSON.stringify(payload))
}

// --- robustness: odd input never throws; text still round-trips -------------
const nasty = ['$', '$(', '$((', '${', '`', '"', "'", '\\', '#', '# ', '2>', '<<<', '&>', '((', '))', ';;',
  '<<EOF', '${A', '$(echo', '`echo', 'a\nb', '<>&"', '\u0000', 'héllo 漢字 🙂', 'ls 2>&1',
  '$('.repeat(50), '('.repeat(100), '"'.repeat(10), '\t\r\n  ']
for (const input of nasty) {
  let out
  assert.doesNotThrow(() => { out = highlightShell(input) }, `highlightShell threw on ${JSON.stringify(input)}`)
  checkText(input, out, JSON.stringify(input))
}
assert.equal(highlightShell(null), '')
assert.equal(highlightShell(undefined), '')
assert.equal(highlightShell(42), '<span class="sh-num">42</span>') // non-strings are stringified and highlighted
assert.equal(highlightShell({toString() { throw new Error('boom') }}), '') // a throwing coercion still cannot escape
assert.equal(highlightShell(Object.create(null)), '')
checks += 5

// --- the example from the contract ------------------------------------------
ok(highlightShell('ls -la /tmp').includes('<span class="sh-cmd">ls</span>'), 'contains <span class="sh-cmd">ls</span>')

console.log(`PASS shell highlighting: ${checks} checks`)
