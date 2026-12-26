// Tests for ui/markdown.mjs — safe markdown renderer for untrusted AI output.
// Run with: node tests/markdown.mjs

import assert from 'node:assert/strict';
import { renderMarkdown } from '../ui/markdown.mjs';

let checks = 0;

function ok(value, message) {
  checks++;
  assert.ok(value, message);
}

function equal(actual, expected, message) {
  checks++;
  assert.equal(actual, expected, message);
}

function includes(haystack, needle, message) {
  checks++;
  assert.ok(
    haystack.includes(needle),
    message || `expected output to include ${JSON.stringify(needle)}; got: ${haystack}`,
  );
}

function excludes(haystack, needle, message) {
  checks++;
  assert.ok(
    !haystack.includes(needle),
    message || `expected output NOT to include ${JSON.stringify(needle)}; got: ${haystack}`,
  );
}

/** Build a fenced code block source string without any backtick escaping noise. */
function fence(lang, body) {
  return '```' + lang + '\n' + body + '\n```';
}

/** Approximate DOM textContent: drop tags, decode the entities we emit. */
function decodeEntities(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x0*27;/gi, "'")
    .replace(/&amp;/g, '&');
}

function textContent(html) {
  return decodeEntities(html.replace(/<[^>]*>/g, ''));
}

/** Pull the single code block out and verify the exact contract structure. */
function extractCode(html) {
  const match =
    /<div class="md-code" data-lang="([^"]*)"><pre><code>([\s\S]*?)<\/code><\/pre><\/div>/.exec(html);
  assert.ok(match, `expected a .md-code block in: ${html}`);
  return { lang: match[1], codeHtml: match[2], text: textContent(match[2]) };
}

// Strong safety invariant: after removing the tags this renderer is allowed to
// emit, no raw "<" or ">" may remain, and there are never anchor tags or hrefs.
const ALLOWED_TAG_RE =
  /<\/?(?:p|br|strong|em|code|span|div|pre|ul|ol|li|blockquote|hr|h3|h4)(?:\s[^<>]*)?>/g;
const ALLOWED_RAW_TAG_RE =
  /^<\/?(?:p|br|strong|em|code|span|div|pre|ul|ol|li|blockquote|hr|h3|h4)(?:\s+(?:class|data-lang)="[^"]*")*\s*>$/;

function assertOnlyAllowedMarkup(html, label = 'output') {
  const rest = html.replace(ALLOWED_TAG_RE, '');
  ok(!rest.includes('<'), `${label}: raw '<' outside allowed tags; got: ${html}`);
  ok(!rest.includes('>'), `${label}: raw '>' outside allowed tags; got: ${html}`);
  // Every raw tag must be one of ours and carry only class/data-lang attrs.
  const rawTags = html.match(/<[^>]*>/g) || [];
  for (const tag of rawTags) {
    ok(
      ALLOWED_RAW_TAG_RE.test(tag),
      `${label}: unexpected or unsafe raw tag ${JSON.stringify(tag)} in: ${html}`,
    );
    ok(!/\son[a-z]+\s*=/i.test(tag), `${label}: event handler attribute in raw tag ${tag}`);
    ok(!/\b(?:href|src)\s*=/i.test(tag), `${label}: href/src attribute in raw tag ${tag}`);
  }
  ok(!/<a[\s>]/i.test(html), `${label}: must not contain <a> tags; got: ${html}`);
}

// ===========================================================================
// 1. Plain text, paragraphs, single newlines -> <br>
// ===========================================================================
equal(renderMarkdown(''), '', 'empty input renders to empty string');
equal(renderMarkdown('   \n\t\n'), '', 'whitespace-only input renders to empty string');
equal(renderMarkdown('hello world'), '<p>hello world</p>', 'plain paragraph');
equal(renderMarkdown('line one\nline two'), '<p>line one<br>line two</p>', 'single newline -> <br>');
equal(renderMarkdown('first\n\nsecond'), '<p>first</p><p>second</p>', 'blank line splits paragraphs');
equal(renderMarkdown('a\nb\n\nc'), '<p>a<br>b</p><p>c</p>', 'newlines and paragraphs together');
equal(renderMarkdown('a\r\nb'), '<p>a<br>b</p>', 'CRLF normalises to <br>');
equal(renderMarkdown('line1\nline2\nline3'), '<p>line1<br>line2<br>line3</p>', 'multiple newlines -> multiple <br>');
includes(renderMarkdown('line one\nline two'), '<br>', 'single newline must produce a <br>');

// ===========================================================================
// 2. Escaping / raw HTML must never pass through
// ===========================================================================
{
  const out = renderMarkdown('<script>alert("xss")</script>');
  excludes(out, '<script', 'script tag is escaped');
  includes(out, '&lt;script&gt;', 'escaped opening script tag present');
  includes(out, '&lt;/script&gt;', 'escaped closing script tag present');
  assertOnlyAllowedMarkup(out, 'script text');
}
{
  const out = renderMarkdown('<img src=x onerror=alert(1)>');
  excludes(out, '<img', 'img tag is escaped');
  includes(out, '&lt;img', 'escaped img tag present');
  assertOnlyAllowedMarkup(out, 'img text');
}
{
  const out = renderMarkdown('before <b>bold</b> and <span class="x">span</span> after');
  excludes(out, '<b>', 'raw <b> never passes through');
  excludes(out, '<span class="x">', 'raw <span> never passes through');
  includes(out, '&lt;b&gt;bold&lt;/b&gt;', 'raw HTML is shown as escaped text');
  assertOnlyAllowedMarkup(out, 'raw html text');
}
{
  const out = renderMarkdown('<a href="javascript:alert(1)">click me</a>');
  excludes(out, '<a', 'raw anchor is escaped');
  includes(out, '&lt;a href=&quot;javascript:alert(1)&quot;&gt;', 'raw anchor shown as text');
  equal(out, '<p>&lt;a href=&quot;javascript:alert(1)&quot;&gt;click me&lt;/a&gt;</p>', 'raw anchor fully escaped');
  assertOnlyAllowedMarkup(out, 'raw anchor');
}
{
  const out = renderMarkdown('## <img src=x onerror=alert(1)>');
  excludes(out, '<img', 'heading content is escaped');
  includes(out, '<h3 class="md-h">&lt;img', 'heading escaped content present');
  assertOnlyAllowedMarkup(out, 'img in heading');
}
{
  // Malicious language token must be attribute-escaped and never break out.
  const out = renderMarkdown(fence('bash" onclick="alert(1)', 'echo hi'));
  includes(out, 'data-lang="bash&quot;"', 'data-lang attribute is escaped');
  excludes(out, 'onclick=', 'attribute injection does not survive');
  assertOnlyAllowedMarkup(out, 'lang attribute injection');
}
{
  const out = renderMarkdown(fence('<script>alert(1)</script>', 'code'));
  excludes(out, '<script', 'lang token <script> is escaped');
  includes(out, 'data-lang="&lt;script&gt;alert(1)&lt;/script&gt;"', 'lang token escaped in data-lang');
  assertOnlyAllowedMarkup(out, 'script in lang token');
}
{
  const out = renderMarkdown('**<script>alert(1)</script>**');
  excludes(out, '<script', 'emphasis content is escaped');
  includes(out, '<strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong>', 'bold around escaped script');
  assertOnlyAllowedMarkup(out, 'script in bold');
}

// ===========================================================================
// 3. Headings (#..#### -> <h3>/<h4> with class md-h)
// ===========================================================================
equal(renderMarkdown('# Title'), '<h3 class="md-h">Title</h3>', '# heading -> h3.md-h');
equal(renderMarkdown('## Sub'), '<h3 class="md-h">Sub</h3>', '## heading -> h3.md-h');
equal(renderMarkdown('### Small'), '<h4 class="md-h">Small</h4>', '### heading -> h4.md-h');
equal(renderMarkdown('#### Smaller'), '<h4 class="md-h">Smaller</h4>', '#### heading -> h4.md-h');
equal(
  renderMarkdown('## Hello **Flux**'),
  '<h3 class="md-h">Hello <strong>Flux</strong></h3>',
  'inline formatting works inside headings',
);
equal(renderMarkdown('# Title ##'), '<h3 class="md-h">Title</h3>', 'closing hashes are stripped');
equal(renderMarkdown('#not a heading'), '<p>#not a heading</p>', '# without a space is not a heading');
equal(renderMarkdown('text\n## Heading\nafter'), '<p>text</p><h3 class="md-h">Heading</h3><p>after</p>', 'heading interrupts a paragraph');

// ===========================================================================
// 4. Bold / italic, including nesting and snake_case protection
// ===========================================================================
equal(renderMarkdown('**bold**'), '<p><strong>bold</strong></p>', '**bold**');
equal(renderMarkdown('__bold__'), '<p><strong>bold</strong></p>', '__bold__');
equal(renderMarkdown('*italic*'), '<p><em>italic</em></p>', '*italic*');
equal(renderMarkdown('_italic_'), '<p><em>italic</em></p>', '_italic_');
equal(
  renderMarkdown('**bold** and __bold__ and *italic* and _italic_'),
  '<p><strong>bold</strong> and <strong>bold</strong> and <em>italic</em> and <em>italic</em></p>',
  'bold and italic in one line',
);
equal(renderMarkdown('***both***'), '<p><strong><em>both</em></strong></p>', '***bold italic***');
equal(
  renderMarkdown('**bold *nested italic***'),
  '<p><strong>bold <em>nested italic</em></strong></p>',
  'nested italic inside bold',
);
equal(
  renderMarkdown('_a **b**_'),
  '<p><em>a <strong>b</strong></em></p>',
  'nested bold inside italic',
);
equal(
  renderMarkdown('before **bold** middle *italic* after'),
  '<p>before <strong>bold</strong> middle <em>italic</em> after</p>',
  'emphasis inside a sentence',
);
equal(renderMarkdown('**bold***'), '<p><strong>bold</strong>*</p>', 'extra trailing delimiter stays literal');
equal(renderMarkdown('** bold **'), '<p>** bold **</p>', 'whitespace-padded delimiters are literal');
equal(renderMarkdown('a * b * c'), '<p>a * b * c</p>', 'spaced asterisks are literal');
equal(renderMarkdown('2 * 3 * 4'), '<p>2 * 3 * 4</p>', 'multiplication asterisks are literal');
equal(renderMarkdown('**unclosed'), '<p>**unclosed</p>', 'unclosed bold is literal');
equal(renderMarkdown('*unclosed'), '<p>*unclosed</p>', 'unclosed italic is literal');
equal(renderMarkdown('_unclosed'), '<p>_unclosed</p>', 'unclosed underscore italic is literal');
equal(renderMarkdown('__unclosed'), '<p>__unclosed</p>', 'unclosed double underscore is literal');
equal(renderMarkdown('\\*not italic\\*'), '<p>*not italic*</p>', 'backslash-escaped asterisks are literal');
equal(renderMarkdown('\\_not italic\\_'), '<p>_not italic_</p>', 'backslash-escaped underscores are literal');

// snake_case_words must never be mangled by italic/bold handling.
equal(renderMarkdown('snake_case_words'), '<p>snake_case_words</p>', 'snake_case_words is untouched');
equal(renderMarkdown('foo_bar_baz'), '<p>foo_bar_baz</p>', 'foo_bar_baz is untouched');
equal(renderMarkdown('my_var_name_value'), '<p>my_var_name_value</p>', 'long snake_case identifier is untouched');
equal(renderMarkdown('foo__bar__baz'), '<p>foo__bar__baz</p>', 'intraword double underscores stay literal');
excludes(renderMarkdown('snake_case_words'), '<em>', 'snake_case_words has no <em>');
excludes(renderMarkdown('snake_case_words'), '<strong>', 'snake_case_words has no <strong>');
equal(renderMarkdown('my_var_name and _em_'), '<p>my_var_name and <em>em</em></p>', 'snake_case and real _emphasis_ coexist');
equal(renderMarkdown('__init__ method'), '<p><strong>init</strong> method</p>', '__init__ dunder still works as bold');
equal(
  renderMarkdown('use `snake_case_name` and *emphasis*'),
  '<p>use <code class="md-inline">snake_case_name</code> and <em>emphasis</em></p>',
  'inline code keeps snake_case while emphasis still works',
);

// ===========================================================================
// 5. Inline code
// ===========================================================================
equal(
  renderMarkdown('`const x = 1;`'),
  '<p><code class="md-inline">const x = 1;</code></p>',
  'inline code -> code.md-inline',
);
equal(
  renderMarkdown('run `npm test` now'),
  '<p>run <code class="md-inline">npm test</code> now</p>',
  'inline code inside a sentence',
);
{
  const out = renderMarkdown('use `echo "<hi>"` here');
  includes(out, '<code class="md-inline">', 'inline code class present');
  includes(out, '&lt;hi&gt;', 'inline code content is escaped');
  excludes(out, '<hi>', 'raw <hi> never passes through');
  equal(textContent(out), 'use echo "<hi>" here', 'inline code textContent round-trips');
  assertOnlyAllowedMarkup(out, 'inline code');
}
{
  const code = '**not bold** and _not italic_ and [x](https://y) and <script>';
  const out = renderMarkdown('`' + code + '`');
  includes(out, '**not bold**', 'inline code keeps asterisks literal');
  includes(out, '_not italic_', 'inline code keeps underscores literal');
  includes(out, '[x](https://y)', 'inline code keeps link syntax literal');
  includes(out, '&lt;script&gt;', 'inline code escapes HTML');
  excludes(out, '<strong>', 'no bold inside inline code');
  excludes(out, '<em>', 'no italic inside inline code');
  excludes(out, 'md-url', 'no link inside inline code');
  excludes(out, '<script', 'no script inside inline code');
  equal(textContent(out), code, 'inline code textContent round-trips');
  assertOnlyAllowedMarkup(out, 'inline code literal');
}
{
  const out = renderMarkdown('a `x` b `y` c');
  equal(
    out,
    '<p>a <code class="md-inline">x</code> b <code class="md-inline">y</code> c</p>',
    'multiple inline code spans',
  );
}
{
  // Not a closed span: the backtick stays literal; nothing throws.
  const out = renderMarkdown('an `unclosed span');
  equal(out, '<p>an `unclosed span</p>', 'unclosed backtick is literal');
}

// ===========================================================================
// 6. Fenced code blocks
// ===========================================================================
{
  const body = 'for i in 1 2 3; do\n  echo "item $i" # show\n done';
  const html = renderMarkdown(fence('bash', body));
  includes(html, '<div class="md-code" data-lang="bash"><pre><code>', 'bash fence structure');
  includes(html, 'class="hljs-keyword"', 'bash fence has hljs keyword span');
  includes(html, 'class="hljs-built_in"', 'bash fence has hljs built_in span');
  includes(html, 'class="hljs-string"', 'bash fence has hljs string span');
  includes(html, 'class="hljs-comment"', 'bash fence has hljs comment span');
  excludes(html, '<p>', 'fence is not wrapped in a paragraph');
  const code = extractCode(html);
  equal(code.lang, 'bash', 'data-lang is bash');
  equal(code.text, body, 'bash code textContent round-trips exactly');
  includes(code.codeHtml, '&quot;item ', 'code quotes are escaped in markup');
  includes(code.codeHtml, '<span class="hljs-variable">$i</span>', 'bash fence highlights variables');
  assertOnlyAllowedMarkup(html, 'bash fence');
}
{
  const body = 'def greet(name):\n    return "hi " + name';
  const html = renderMarkdown(fence('python', body));
  includes(html, 'data-lang="python"', 'python fence data-lang');
  includes(html, 'class="hljs-keyword"', 'python hljs-keyword span');
  includes(html, 'class="hljs-title', 'python hljs-title span');
  includes(html, 'class="hljs-string"', 'python hljs-string span');
  const code = extractCode(html);
  equal(code.text, body, 'python code textContent round-trips exactly');
  assertOnlyAllowedMarkup(html, 'python fence');
}
{
  // JSON exercises hljs-attr / hljs-number / hljs-literal.
  const body = '{"name": "flux", "count": 3, "ok": true}';
  const html = renderMarkdown(fence('json', body));
  includes(html, 'data-lang="json"', 'json fence data-lang');
  includes(html, 'hljs-attr', 'json hljs-attr span');
  includes(html, 'hljs-number', 'json hljs-number span');
  includes(html, 'hljs-literal', 'json hljs-literal span');
  equal(extractCode(html).text, body, 'json code textContent round-trips exactly');
  assertOnlyAllowedMarkup(html, 'json fence');
}
{
  // Unknown language: structure stays, but content is plain escaped text.
  const body = '<tag attr="x"> & **not bold** [x](https://y) _not em_';
  const html = renderMarkdown(fence('brainfuck', body));
  includes(html, '<div class="md-code" data-lang="brainfuck"><pre><code>', 'unknown lang fence structure');
  includes(
    html,
    '&lt;tag attr=&quot;x&quot;&gt; &amp; **not bold** [x](https://y) _not em_',
    'unknown lang content is fully plain-escaped',
  );
  excludes(html, 'hljs-', 'unknown lang has no hljs spans');
  excludes(html, '<strong>', 'unknown lang fence is not inline-processed (bold)');
  excludes(html, '<em>', 'unknown lang fence is not inline-processed (italic)');
  excludes(html, 'md-url', 'unknown lang fence is not inline-processed (link)');
  const code = extractCode(html);
  equal(code.lang, 'brainfuck', 'unknown language token is kept in data-lang');
  equal(code.text, body, 'unknown lang code textContent round-trips exactly');
  assertOnlyAllowedMarkup(html, 'unknown lang fence');
}
{
  // No language: plain escaped text, empty data-lang.
  const body = '**bold** [x](https://y) <b>raw</b> & "q"';
  const html = renderMarkdown(fence('', body));
  includes(html, '<div class="md-code" data-lang=""><pre><code>', 'no-lang fence has data-lang=""');
  includes(
    html,
    '**bold** [x](https://y) &lt;b&gt;raw&lt;/b&gt; &amp; &quot;q&quot;',
    'no-lang fence content is plain-escaped',
  );
  excludes(html, 'hljs-', 'no-lang fence has no hljs spans');
  excludes(html, '<strong>', 'no-lang fence is not inline-processed (bold)');
  excludes(html, 'md-url', 'no-lang fence is not inline-processed (link)');
  const code = extractCode(html);
  equal(code.lang, '', 'data-lang is empty without a language');
  equal(code.text, body, 'no-lang code textContent round-trips exactly');
  assertOnlyAllowedMarkup(html, 'no-lang fence');
}
{
  // ** inside a highlighted fence must stay literal (no inline processing).
  const body = 'echo "**bold** and _it_ and [x](https://y)"';
  const html = renderMarkdown(fence('bash', body));
  includes(html, '**bold**', '** inside a bash fence stays literal');
  includes(html, '_it_', '_it_ inside a bash fence stays literal');
  includes(html, '[x](https://y)', '[x](url) inside a bash fence stays literal');
  excludes(html, '<strong>', 'no bold inside a bash fence');
  excludes(html, '<em>', 'no italic inside a bash fence');
  excludes(html, 'md-url', 'no link span inside a bash fence');
  equal(extractCode(html).text, body, 'bash fence textContent keeps literal markdown');
  assertOnlyAllowedMarkup(html, 'literal markdown in fence');
}
{
  // HTML inside a highlighted fence is escaped by hljs (and by us for plain).
  const body = 'echo "<script>alert(1)</script>"';
  const html = renderMarkdown(fence('bash', body));
  excludes(html, '<script', 'script inside bash fence is escaped');
  includes(html, '&lt;script&gt;alert(1)&lt;/script&gt;', 'escaped script visible in code');
  equal(extractCode(html).text, body, 'script code textContent round-trips exactly');
  assertOnlyAllowedMarkup(html, 'script in bash fence');
}
{
  // Unclosed fence: rest of the message is code (never throws, never eats text).
  const html = renderMarkdown('```bash\necho hi');
  includes(html, 'data-lang="bash"', 'unclosed fence still has a code block');
  includes(html, 'hljs-built_in', 'unclosed fence is highlighted');
  equal(extractCode(html).text, 'echo hi', 'unclosed fence code content');
  assertOnlyAllowedMarkup(html, 'unclosed fence');
}
{
  // Empty fence.
  const html = renderMarkdown(fence('bash', ''));
  includes(html, '<div class="md-code" data-lang="bash"><pre><code></code></pre></div>', 'empty fence structure');
  equal(extractCode(html).text, '', 'empty fence has empty code');
}
{
  // Language aliases resolve to the registered grammar but data-lang is raw.
  const html = renderMarkdown(fence('js', 'const x = 1;'));
  includes(html, 'data-lang="js"', 'alias data-lang is preserved');
  includes(html, 'hljs-keyword', 'js alias is highlighted as javascript');
  equal(extractCode(html).text, 'const x = 1;', 'js alias code round-trips');
  const py = renderMarkdown(fence('py', 'x = 1'));
  includes(py, 'data-lang="py"', 'py alias data-lang is preserved');
  includes(py, 'hljs-number', 'py alias is highlighted as python');
  equal(extractCode(py).text, 'x = 1', 'py alias code round-trips');
}
{
  // Tilde fences work too.
  const html = renderMarkdown('~~~json\n{"a": 1}\n~~~');
  includes(html, 'data-lang="json"', 'tilde fence data-lang');
  includes(html, 'hljs-attr', 'tilde fence is highlighted');
  equal(extractCode(html).text, '{"a": 1}', 'tilde fence code round-trips');
  assertOnlyAllowedMarkup(html, 'tilde fence');
}
{
  // Fence followed by a paragraph.
  const html = renderMarkdown(fence('bash', 'echo hi') + '\n\nafter code');
  includes(html, '</code></pre></div><p>after code</p>', 'paragraph after fence');
}

// ===========================================================================
// 7. Lists (unordered, ordered, one level of nesting, inline formatting)
// ===========================================================================
equal(renderMarkdown('- one\n- two\n- three'), '<ul><li>one</li><li>two</li><li>three</li></ul>', 'dash list');
equal(renderMarkdown('* a\n* b'), '<ul><li>a</li><li>b</li></ul>', 'asterisk list');
equal(renderMarkdown('+ a\n+ b'), '<ul><li>a</li><li>b</li></ul>', 'plus list');
equal(renderMarkdown('1. first\n2. second'), '<ol><li>first</li><li>second</li></ol>', 'ordered list');
equal(renderMarkdown('1) first\n2) second'), '<ol><li>first</li><li>second</li></ol>', 'ordered list with )');
equal(
  renderMarkdown('- parent\n  - child one\n  - child two\n- sibling'),
  '<ul><li>parent<ul><li>child one</li><li>child two</li></ul></li><li>sibling</li></ul>',
  'one-level nested unordered list',
);
equal(
  renderMarkdown('1. one\n   - a\n   - b\n2. two'),
  '<ol><li>one<ul><li>a</li><li>b</li></ul></li><li>two</li></ol>',
  'nested unordered list inside ordered list',
);
equal(
  renderMarkdown('- a\n  1. one\n  2. two'),
  '<ul><li>a<ol><li>one</li><li>two</li></ol></li></ul>',
  'nested ordered list inside unordered list',
);
equal(
  renderMarkdown('- **bold** and *italic* and `code` and [link](https://x.test)'),
  '<ul><li><strong>bold</strong> and <em>italic</em> and <code class="md-inline">code</code> and link<span class="md-url"> (https://x.test)</span></li></ul>',
  'inline formatting works inside list items',
);
equal(
  renderMarkdown('- a\n- b\n\nafter'),
  '<ul><li>a</li><li>b</li></ul><p>after</p>',
  'list followed by a paragraph',
);
equal(
  renderMarkdown('- a\n\n- b'),
  '<ul><li>a</li><li>b</li></ul>',
  'blank line between list items keeps one list',
);
equal(
  renderMarkdown('- a\n\n1. b'),
  '<ul><li>a</li></ul><ol><li>b</li></ol>',
  'switching list type starts a new list',
);
equal(
  renderMarkdown('- a\n  continued\n- b'),
  '<ul><li>a<br>continued</li><li>b</li></ul>',
  'indented continuation line inside a list item',
);
equal(
  renderMarkdown('- item with `code` and **bold**'),
  '<ul><li>item with <code class="md-inline">code</code> and <strong>bold</strong></li></ul>',
  'inline code and bold in a single list item',
);
{
  const html = renderMarkdown('- see [docs](https://example.com/docs)\n- second');
  includes(html, '<span class="md-url"> (https://example.com/docs)</span>', 'link in list item renders url span');
  excludes(html, '<a', 'no anchor from list item link');
  assertOnlyAllowedMarkup(html, 'list link');
}
{
  // A plain paragraph that starts with "* " is a list; "*emphasis*" is not.
  equal(renderMarkdown('*emphasis*'), '<p><em>emphasis</em></p>', 'leading asterisk emphasis is not a list');
  equal(renderMarkdown('1. item'), '<ol><li>item</li></ol>', 'single ordered item');
}

// ===========================================================================
// 8. Blockquotes
// ===========================================================================
equal(renderMarkdown('> quoted'), '<blockquote><p>quoted</p></blockquote>', 'simple blockquote');
equal(
  renderMarkdown('> **bold** and *italic* and `code`'),
  '<blockquote><p><strong>bold</strong> and <em>italic</em> and <code class="md-inline">code</code></p></blockquote>',
  'inline formatting works inside blockquotes',
);
equal(
  renderMarkdown('> first\n> second'),
  '<blockquote><p>first<br>second</p></blockquote>',
  'single newline inside blockquote -> <br>',
);
equal(
  renderMarkdown('> one\n>\n> two'),
  '<blockquote><p>one</p><p>two</p></blockquote>',
  'blank quote line splits blockquote paragraphs',
);
equal(
  renderMarkdown('> - a\n> - b'),
  '<blockquote><ul><li>a</li><li>b</li></ul></blockquote>',
  'list inside blockquote',
);
equal(
  renderMarkdown('> q\n\nafter'),
  '<blockquote><p>q</p></blockquote><p>after</p>',
  'paragraph after blockquote',
);
{
  const html = renderMarkdown('> see [docs](https://example.com/docs)');
  includes(html, '<span class="md-url"> (https://example.com/docs)</span>', 'link inside blockquote renders url span');
  excludes(html, '<a', 'no anchor inside blockquote');
  assertOnlyAllowedMarkup(html, 'blockquote link');
}
{
  const html = renderMarkdown('> <script>alert(1)</script>');
  excludes(html, '<script', 'script inside blockquote is escaped');
  includes(html, '&lt;script&gt;alert(1)&lt;/script&gt;', 'escaped script in blockquote');
  assertOnlyAllowedMarkup(html, 'blockquote script');
}
{
  const html = renderMarkdown('> ```bash\n> echo hi\n> ```');
  includes(html, 'data-lang="bash"', 'fence inside blockquote is highlighted');
  equal(extractCode(html).text, 'echo hi', 'fence inside blockquote round-trips');
  assertOnlyAllowedMarkup(html, 'blockquote fence');
}

// ===========================================================================
// 9. Horizontal rules
// ===========================================================================
equal(renderMarkdown('---'), '<hr>', '--- is <hr>');
equal(renderMarkdown('***'), '<hr>', '*** is <hr>');
equal(renderMarkdown('___'), '<hr>', '___ is <hr>');
equal(renderMarkdown('- - -'), '<hr>', '- - - is <hr>');
equal(renderMarkdown('* * *'), '<hr>', '* * * is <hr>');
equal(renderMarkdown('a\n\n---\n\nb'), '<p>a</p><hr><p>b</p>', 'hr between paragraphs');
equal(renderMarkdown('--'), '<p>--</p>', 'two dashes are not a rule');
equal(renderMarkdown('---x'), '<p>---x</p>', 'dashes with text are not a rule');
excludes(renderMarkdown('- item\n- item2'), '<hr>', 'list is not misread as a rule');

// ===========================================================================
// 10. Links: plain text + .md-url span, never <a>, no javascript: URLs
// ===========================================================================
equal(
  renderMarkdown('[Flux](https://example.com/a?b=1&c=2)'),
  '<p>Flux<span class="md-url"> (https://example.com/a?b=1&amp;c=2)</span></p>',
  'link renders text + escaped url span',
);
{
  const html = renderMarkdown('[Flux](https://example.com)');
  excludes(html, '<a', 'link never emits <a>');
  excludes(html, 'href', 'link never emits href');
  excludes(html, 'target=', 'link never emits target');
  includes(html, 'Flux', 'link text present');
  assertOnlyAllowedMarkup(html, 'link');
}
equal(
  renderMarkdown('[Wiki](https://en.wikipedia.org/wiki/Foo_(bar))'),
  '<p>Wiki<span class="md-url"> (https://en.wikipedia.org/wiki/Foo_(bar))</span></p>',
  'balanced parentheses in URL are preserved',
);
equal(
  renderMarkdown('[<b>Flux</b>](https://example.com)'),
  '<p>&lt;b&gt;Flux&lt;/b&gt;<span class="md-url"> (https://example.com)</span></p>',
  'link label is HTML-escaped',
);
equal(
  renderMarkdown('[docs](/docs/start)'),
  '<p>docs<span class="md-url"> (/docs/start)</span></p>',
  'relative link url is rendered as text',
);
equal(
  renderMarkdown('[top](#top)'),
  '<p>top<span class="md-url"> (#top)</span></p>',
  'fragment link url is rendered as text',
);
equal(
  renderMarkdown('[mail](mailto:hi@example.com)'),
  '<p>mail<span class="md-url"> (mailto:hi@example.com)</span></p>',
  'mailto link is allowed as plain text',
);
equal(
  renderMarkdown('see [Flux](https://example.com) and [docs](/docs)'),
  '<p>see Flux<span class="md-url"> (https://example.com)</span> and docs<span class="md-url"> (/docs)</span></p>',
  'multiple links in one paragraph',
);
{
  // Raw URLs are never auto-linked.
  const html = renderMarkdown('https://example.com and www.example.com');
  excludes(html, 'md-url', 'bare URLs are not turned into link markup');
  excludes(html, '<a', 'bare URLs never become anchors');
}

// Dangerous schemes: URL text is dropped entirely; only the label stays.
const dangerousLinks = [
  ['javascript:alert(1)', 'click'],
  ['JaVaScRiPt:alert(1)', 'click'],
  [' javascript:alert(1) ', 'click'],
  ['java\tscript:alert(1)', 'click'],
  ['data:text/html,<script>alert(1)</script>', 'click'],
  ['vbscript:msgbox(1)', 'click'],
  ['file:///etc/passwd', 'click'],
];
for (const [url, label] of dangerousLinks) {
  const html = renderMarkdown('[' + label + '](' + url + ')');
  equal(html, '<p>' + label + '</p>', `dangerous link ${JSON.stringify(url)} renders label only`);
  excludes(html, 'javascript:', `no javascript: URL for ${JSON.stringify(url)}`);
  excludes(html, 'data:', `no data: URL for ${JSON.stringify(url)}`);
  excludes(html, 'vbscript:', `no vbscript: URL for ${JSON.stringify(url)}`);
  excludes(html, 'file:', `no file: URL for ${JSON.stringify(url)}`);
  excludes(html, 'md-url', `no url span for dangerous ${JSON.stringify(url)}`);
  excludes(html, '<a', 'no anchor for dangerous link');
  assertOnlyAllowedMarkup(html, `dangerous link ${url}`);
}
{
  // A dangerous link next to a safe one: only the safe URL is shown.
  const html = renderMarkdown('[bad](javascript:alert(1)) and [good](https://example.com)');
  equal(
    html,
    '<p>bad and good<span class="md-url"> (https://example.com)</span></p>',
    'dangerous link URL dropped while safe link remains',
  );
  excludes(html, 'javascript:', 'javascript: URL dropped from mixed line');
  excludes(html, '<a', 'no anchors from mixed line');
  assertOnlyAllowedMarkup(html, 'mixed links');
}
{
  // Link syntax inside code is literal.
  const inline = renderMarkdown('`[x](https://y)`');
  excludes(inline, 'md-url', 'link syntax in inline code is not processed');
  includes(inline, '[x](https://y)', 'link syntax in inline code is literal');
  const fenced = renderMarkdown(fence('text', '[x](javascript:alert(1))'));
  excludes(fenced, 'md-url', 'link syntax in fence is not processed');
  includes(fenced, '[x](javascript:alert(1))', 'link syntax inside fence stays literal');
  excludes(fenced, '<a', 'no anchor from fenced link syntax');
}

// ===========================================================================
// 11. Tables are not supported: their lines stay plain paragraphs
// ===========================================================================
{
  const source = '| a | b |\n| --- | --- |\n| 1 | 2 |';
  const html = renderMarkdown(source);
  equal(
    html,
    '<p>| a | b |<br>| --- | --- |<br>| 1 | 2 |</p>',
    'table lines render as a plain paragraph with <br>',
  );
  excludes(html, '<table', 'no table markup');
  excludes(html, '<th', 'no th markup');
  excludes(html, '<td', 'no td markup');
  assertOnlyAllowedMarkup(html, 'table lines');
}

// ===========================================================================
// 12. Combined realistic assistant message
// ===========================================================================
{
  const message = [
    '## Fix the build',
    '',
    'Run this:',
    '',
    fence('bash', 'npm test && git status'),
    '',
    '- **Bold** step with `inline` code',
    '- Read the [docs](https://example.com/docs)',
    '',
    '> Note: _careful_ with `rm -rf`',
    '',
    '---',
    '',
    'Done.',
  ].join('\n');
  const html = renderMarkdown(message);
  includes(html, '<h3 class="md-h">Fix the build</h3>', 'combined: heading');
  includes(html, '<div class="md-code" data-lang="bash">', 'combined: code block');
  includes(html, '<span class="hljs-built_in">', 'combined: highlighted code');
  includes(html, '<ul><li><strong>Bold</strong> step with <code class="md-inline">inline</code> code</li>', 'combined: list with inline formatting');
  includes(html, '<span class="md-url"> (https://example.com/docs)</span>', 'combined: link url span');
  includes(html, '<blockquote><p>Note: <em>careful</em> with <code class="md-inline">rm -rf</code></p></blockquote>', 'combined: blockquote');
  includes(html, '<hr>', 'combined: hr');
  includes(html, '<p>Done.</p>', 'combined: final paragraph');
  equal(extractCode(html).text, 'npm test && git status', 'combined: code round-trips');
  excludes(html, '<a', 'combined: no anchors');
  excludes(html, '<script', 'combined: no scripts');
  assertOnlyAllowedMarkup(html, 'combined message');
}

// ===========================================================================
// 13. Never throw on any input; worst case is escaped text with <br>
// ===========================================================================
{
  const throwingToString = {
    toString() {
      throw new Error('boom');
    },
  };
  const nullProto = Object.create(null);
  const stringable = {
    toString() {
      return '<script>alert(1)</script>';
    },
  };
  const weirdInputs = [
    null,
    undefined,
    0,
    42,
    -1,
    true,
    false,
    '',
    '   ',
    '\n\n\n',
    {},
    [],
    ['**x**'],
    nullProto,
    throwingToString,
    stringable,
    Symbol('mark'),
    '`unclosed',
    '``',
    '**unclosed',
    '*unclosed',
    '_unclosed',
    '__unclosed',
    '```unclosed',
    '~~~unclosed',
    '> ',
    '- ',
    '1. ',
    '---',
    '***',
    '___',
    '[x](',
    '[x](url',
    '[x](javascript:alert(1)',
    '![img](https://example.com/x.png)',
    '\u0000x',
    '<'.repeat(500),
    '>'.repeat(500),
    '&'.repeat(500),
    'a\n'.repeat(200) + 'b',
    '**'.repeat(60),
    '_'.repeat(60),
    '*'.repeat(60) + 'x' + '*'.repeat(60),
    fence('bash', ('echo hi\n').repeat(50)),
    '|a|\n|-|\n|1|',
    '1. a\n2. b\n   - c\n   - d\n3. e',
  ];
  for (const input of weirdInputs) {
    let out;
    try {
      out = renderMarkdown(input);
    } catch (error) {
      assert.fail(`renderMarkdown threw for input ${String(input)}: ${error && error.stack}`);
    }
    ok(typeof out === 'string', 'renderMarkdown always returns a string');
    assertOnlyAllowedMarkup(out, 'weird input');
  }
  equal(renderMarkdown(nullProto), '', 'null-prototype object does not throw and renders empty');
  equal(renderMarkdown(throwingToString), '', 'throwing toString does not throw and renders empty');
  equal(
    renderMarkdown(stringable),
    '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
    'custom toString output is escaped',
  );
  equal(renderMarkdown('<'.repeat(500)), '<p>' + '&lt;'.repeat(500) + '</p>', 'many angle brackets are escaped');
  equal(renderMarkdown('---'), '<hr>', 'lone rule does not throw');
  equal(renderMarkdown(fence('bash', 'echo hi').repeat(1)), renderMarkdown(fence('bash', 'echo hi')), 'deterministic output');
}

// Deterministic fuzz across markdown + HTML + URL payload characters.
{
  let seed = 0x5eed1234;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const alphabet = [
    '<', '>', '&', '"', "'", '*', '_', '`', '[', ']', '(', ')', '#', '-', '+', '.', '!', '|', '~', '\\',
    ':', '/', ' ', '\n', '\t', 'a', 'b', 'c', 'x', '1', '2', '=', 's', 'q', 'h', 'r', 'e', 'f',
  ];
  const nasty = [
    'javascript:alert(1)',
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    'data:text/html,<script>alert(1)</script>',
    '"><svg onload=alert(1)>',
    '</code></pre></div><script>alert(1)</script>',
    '&#106;avascript:alert(1)',
  ];
  for (let n = 0; n < 400; n++) {
    const parts = [];
    const count = 1 + Math.floor(nextRand() * 18);
    for (let k = 0; k < count; k++) {
      if (nextRand() < 0.18) parts.push(nasty[Math.floor(nextRand() * nasty.length)]);
      else parts.push(alphabet[Math.floor(nextRand() * alphabet.length)]);
    }
    const input = parts.join('');
    let out;
    try {
      out = renderMarkdown(input);
    } catch (error) {
      assert.fail(`renderMarkdown threw on fuzz input ${JSON.stringify(input)}: ${error && error.stack}`);
    }
    ok(typeof out === 'string', 'fuzz: always returns a string');
    assertOnlyAllowedMarkup(out, 'fuzz input ' + JSON.stringify(input));
  }
  // Explicit XSS corpus: no anchor, no script, no javascript: URL anywhere.
  const xssCorpus = [
    '[x](javascript:alert(1))',
    '[x](JAVASCRIPT:alert(1))',
    '[x](javascript&#58;alert(1))',
    '[x](java\nscript:alert(1))',
    '[x](data:text/html,<script>alert(1)</script>)',
    '[x](vbscript:msgbox(1))',
    '![x](javascript:alert(1))',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="https://example.com">x</a>',
    '<iframe src="javascript:alert(1)"></iframe>',
    '<svg onload="alert(1)">',
    '<math><mtext><script>alert(1)</script></mtext></math>',
    '<img src="x" onerror="alert(1)">',
    '\"><script>alert(1)</script>',
    "';alert(1);//",
    '`<script>alert(1)</script>`',
    fence('bash', '<script>alert(1)</script>'),
    fence('html', '<script>alert(1)</script>'),
    '## <script>alert(1)</script>',
    '> <script>alert(1)</script>',
    '- <script>alert(1)</script>',
  ];
  for (const input of xssCorpus) {
    const out = renderMarkdown(input);
    assertOnlyAllowedMarkup(out, 'xss corpus ' + JSON.stringify(input));
    excludes(out, '<script', 'xss corpus: no raw <script> for ' + JSON.stringify(input));
    excludes(out, '<iframe', 'xss corpus: no raw <iframe> for ' + JSON.stringify(input));
    excludes(out, '<svg', 'xss corpus: no raw <svg> for ' + JSON.stringify(input));
    excludes(out, '<img', 'xss corpus: no raw <img> for ' + JSON.stringify(input));
    // Only the link forms may contain the text "javascript:"; the sanitizer
    // must drop it from the rendered URL span.
    if (input.startsWith('[x](') || input.startsWith('![x](')) {
      excludes(out, 'javascript:', 'xss corpus: no javascript: URL for ' + JSON.stringify(input));
    }
  }
}

console.log(`PASS markdown rendering — ${checks} checks`);
