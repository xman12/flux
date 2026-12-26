// Safe markdown renderer for UNTRUSTED AI assistant output.
//
// - Pure ES module, DOM-free: importable from plain Node (tests/markdown.mjs)
//   and bundleable by esbuild (ui/main.js). No .css import here; styles live in
//   ui/markdown.css.
// - Everything from the model is HTML-escaped. Raw HTML is never passed
//   through, links are rendered as plain text with a .md-url span (never <a>),
//   and dangerous URL schemes (javascript:, data:, vbscript:, file:) are
//   dropped entirely instead of being shown as a URL.
// - Never throws: any failure falls back to escaped text with <br> newlines.

import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import shell from 'highlight.js/lib/languages/shell';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import sql from 'highlight.js/lib/languages/sql';
import diff from 'highlight.js/lib/languages/diff';
import markdown from 'highlight.js/lib/languages/markdown';
import css from 'highlight.js/lib/languages/css';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import java from 'highlight.js/lib/languages/java';
import ruby from 'highlight.js/lib/languages/ruby';
import php from 'highlight.js/lib/languages/php';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import ini from 'highlight.js/lib/languages/ini';

const LANGUAGES = {
  bash,
  shell,
  json,
  python,
  javascript,
  typescript,
  xml,
  yaml,
  sql,
  diff,
  markdown,
  css,
  go,
  rust,
  c,
  cpp,
  java,
  ruby,
  php,
  dockerfile,
  ini,
};

const REGISTERED = new Set(Object.keys(LANGUAGES));
const LANGUAGE_ALIASES = new Map();
for (const [name, definition] of Object.entries(LANGUAGES)) {
  try {
    hljs.registerLanguage(name, definition);
    const registered = hljs.getLanguage(name);
    const aliases = registered && Array.isArray(registered.aliases) ? registered.aliases : [];
    for (const alias of aliases) {
      const key = String(alias).toLowerCase();
      if (!LANGUAGE_ALIASES.has(key)) LANGUAGE_ALIASES.set(key, name);
    }
  } catch {
    // A broken grammar must never break rendering; it simply stays unhighlighted.
  }
  LANGUAGE_ALIASES.set(name, name);
}
// Common shorthands that highlight.js does not always register itself.
for (const [alias, name] of Object.entries({
  console: 'bash',
  shellsession: 'bash',
  shellscript: 'bash',
  python3: 'python',
  html: 'xml',
  xhtml: 'xml',
  svg: 'xml',
  yml: 'yaml',
  mkd: 'markdown',
  golang: 'go',
  docker: 'dockerfile',
  toml: 'ini',
  conf: 'ini',
  jsonc: 'json',
  json5: 'json',
  'c++': 'cpp',
})) {
  if (REGISTERED.has(name) && !LANGUAGE_ALIASES.has(alias)) LANGUAGE_ALIASES.set(alias, name);
}

// ---------------------------------------------------------------------------
// Escaping / text coercion
// ---------------------------------------------------------------------------

const ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);
}

function coerceText(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  try {
    return String(value);
  } catch {
    return '';
  }
}

function normalizeSource(value) {
  return String(value)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '\uFFFD');
}

// ---------------------------------------------------------------------------
// Small character helpers
// ---------------------------------------------------------------------------

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;
const SPACE_CHAR_RE = /\s/;

function isWordChar(ch) {
  return typeof ch === 'string' && ch !== '' && WORD_CHAR_RE.test(ch);
}

function isSpaceChar(ch) {
  return ch === undefined || ch === '' || SPACE_CHAR_RE.test(ch);
}

const ESCAPABLE = new Set('\\`*_{}[]()#+-.!|>~');

function isEscaped(s, index) {
  let backslashes = 0;
  let i = index - 1;
  while (i >= 0 && s[i] === '\\') {
    backslashes++;
    i--;
  }
  return backslashes % 2 === 1;
}

function isInlineSpecial(ch) {
  return ch === '`' || ch === '[' || ch === '\n' || ch === '*' || ch === '_' || ch === '\\';
}

// ---------------------------------------------------------------------------
// Inline markdown (scanner, so code spans/links are handled before emphasis)
// ---------------------------------------------------------------------------

const BLOCKED_URL_SCHEMES = new Set(['javascript', 'data', 'vbscript', 'file']);

function isSafeLinkUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return false;
  // Strip whitespace/control characters before sniffing the scheme so that
  // "java\tscript:" or " javascript:" cannot sneak through.
  const compact = url.replace(/[\u0000-\u0020\u007f-\u009f]/g, '').toLowerCase();
  const match = /^([a-z][a-z0-9+.-]*):/.exec(compact);
  if (!match) return true; // relative path, fragment, query, //host, ...
  return !BLOCKED_URL_SCHEMES.has(match[1]);
}

function matchLink(s, i) {
  // [label](url) — label may not contain "]"; url may not contain a newline.
  // Parentheses inside the URL are balanced so that
  // [x](javascript:alert(1)) is consumed as one link (and then rejected).
  const closeBracket = s.indexOf(']', i + 1);
  if (closeBracket === -1) return null;
  if (s[closeBracket + 1] !== '(') return null;
  let end = closeBracket + 2;
  let depth = 0;
  let closed = false;
  while (end < s.length && s[end] !== '\n') {
    const c = s[end];
    if (c === '(') {
      depth++;
    } else if (c === ')') {
      if (depth === 0) {
        closed = true;
        break;
      }
      depth--;
    }
    end++;
  }
  if (!closed) return null;
  const url = s.slice(closeBracket + 2, end).trim();
  const label = s.slice(i + 1, closeBracket);
  return { label, url, safe: isSafeLinkUrl(url), end: end + 1 };
}

function matchTripleEmphasis(s, i) {
  const marker = s.slice(i, i + 3);
  if (marker !== '***' && marker !== '___') return null;
  const markerChar = marker[0];
  const prev = i > 0 ? s[i - 1] : '';
  if (markerChar === '_' && prev && isWordChar(prev)) return null;
  const next = s[i + 3];
  if (next === undefined || isSpaceChar(next)) return null;
  let from = i + 3;
  while (from < s.length) {
    const idx = s.indexOf(marker, from);
    if (idx === -1) return null;
    if (idx === i + 3) { from = idx + 1; continue; } // empty emphasis
    if (isEscaped(s, idx)) { from = idx + 1; continue; }
    if (s[idx - 1] === markerChar) { from = idx + 1; continue; }
    if (isSpaceChar(s[idx - 1])) { from = idx + 1; continue; }
    if (markerChar === '_' && idx + 3 < s.length && isWordChar(s[idx + 3])) { from = idx + 1; continue; }
    return { inner: s.slice(i + 3, idx), end: idx + 3 };
  }
  return null;
}

function runLength(s, idx, ch) {
  let n = 0;
  while (s[idx + n] === ch) n++;
  return n;
}

// Heuristic used only when a closing run has 3+ characters: does the content
// before the run still have an unmatched emphasis opener that the extra
// delimiters should close? This makes nested forms such as
// `**bold *italic***`, `__bold _italic___` and `*a **b***` render properly.
function hasUnmatchedOpener(prefix, ch, needed) {
  let balance = 0;
  let i = 0;
  while (i < prefix.length) {
    if (prefix[i] !== ch) {
      i++;
      continue;
    }
    if (isEscaped(prefix, i)) {
      i++;
      continue;
    }
    const run = runLength(prefix, i, ch);
    // Singles only matter when looking for a single opener; doubles when
    // looking for a bold opener. Other runs are a different emphasis level.
    const relevant = needed === 1 ? run === 1 : run === 2;
    if (relevant) {
      const before = i > 0 ? prefix[i - 1] : '';
      const after = prefix[i + run];
      const opens =
        after !== undefined &&
        !isSpaceChar(after) &&
        !(ch === '_' && before && isWordChar(before));
      const closes =
        i > 0 &&
        !isSpaceChar(prefix[i - 1]) &&
        !(ch === '_' && after !== undefined && isWordChar(after));
      if (opens) balance++;
      if (closes) balance--;
    }
    i += run;
  }
  return balance > 0;
}

function findBoldClose(s, openEnd, markerChar) {
  let cursor = openEnd;
  while (cursor < s.length) {
    const idx = s.indexOf(markerChar, cursor);
    if (idx === -1) return -1;
    const run = runLength(s, idx, markerChar);
    if (isEscaped(s, idx)) {
      cursor = idx + run;
      continue;
    }
    if (run < 2) {
      cursor = idx + run;
      continue;
    }
    let closeAt;
    if (run === 2) {
      closeAt = idx;
    } else if (hasUnmatchedOpener(s.slice(openEnd, idx), markerChar, 1)) {
      // Leave the earlier characters of the run for the inner emphasis.
      closeAt = idx + run - 2;
    } else {
      closeAt = idx;
    }
    if (closeAt <= openEnd) {
      cursor = idx + run;
      continue;
    }
    // Content may not end in whitespace: "** bold **" is not emphasis.
    if (isSpaceChar(s[closeAt - 1])) {
      cursor = idx + run;
      continue;
    }
    // For underscores, do not end emphasis in the middle of a word:
    // foo__bar__baz stays literal.
    if (markerChar === '_' && closeAt + 2 < s.length) {
      const after = s[closeAt + 2];
      if (after !== '_' && isWordChar(after)) {
        cursor = idx + run;
        continue;
      }
    }
    return closeAt;
  }
  return -1;
}

function findItalicClose(s, openEnd, markerChar) {
  let cursor = openEnd;
  while (cursor < s.length) {
    const idx = s.indexOf(markerChar, cursor);
    if (idx === -1) return -1;
    const run = runLength(s, idx, markerChar);
    if (isEscaped(s, idx)) {
      cursor = idx + run;
      continue;
    }
    let closeAt;
    if (run === 1) {
      closeAt = idx;
    } else if (run === 2) {
      // A double run belongs to bold; keep scanning.
      cursor = idx + run;
      continue;
    } else if (hasUnmatchedOpener(s.slice(openEnd, idx), markerChar, 2)) {
      // The run closes an inner bold and then this italic: use its last char.
      closeAt = idx + run - 1;
    } else {
      closeAt = idx;
    }
    if (closeAt <= openEnd) {
      cursor = idx + run;
      continue;
    }
    if (isSpaceChar(s[closeAt - 1])) {
      cursor = idx + run;
      continue;
    }
    if (markerChar === '_' && closeAt + 1 < s.length) {
      const after = s[closeAt + 1];
      if (after !== '_' && isWordChar(after)) {
        cursor = idx + run;
        continue;
      }
    }
    return closeAt;
  }
  return -1;
}

function matchBold(s, i) {
  let markerChar = null;
  if (s.startsWith('**', i)) markerChar = '*';
  else if (s.startsWith('__', i)) markerChar = '_';
  if (!markerChar) return null;
  const prev = i > 0 ? s[i - 1] : '';
  if (markerChar === '_' && prev && isWordChar(prev)) return null;
  const next = s[i + 2];
  if (next === undefined || isSpaceChar(next)) return null;
  const close = findBoldClose(s, i + 2, markerChar);
  if (close === -1 || close <= i + 2) return null;
  return { inner: s.slice(i + 2, close), end: close + 2 };
}

function matchItalic(s, i) {
  const ch = s[i];
  if (ch !== '*' && ch !== '_') return null;
  if (s[i + 1] === ch) return null; // "__" / "**" / "***" belong to bold/triple
  const prev = i > 0 ? s[i - 1] : '';
  // Word-boundary aware: "snake_case_words" must not turn into snake<em>case</em>words.
  if (ch === '_' && prev && isWordChar(prev)) return null;
  const next = s[i + 1];
  if (next === undefined || isSpaceChar(next)) return null;
  const close = findItalicClose(s, i + 1, ch);
  if (close === -1 || close <= i + 1) return null;
  return { inner: s.slice(i + 1, close), end: close + 1 };
}

function matchInlineCode(s, i) {
  let ticks = 0;
  while (s[i + ticks] === '`') ticks++;
  let cursor = i + ticks;
  while (cursor < s.length) {
    if (s[cursor] === '`') {
      let run = 0;
      while (s[cursor + run] === '`') run++;
      if (run === ticks) {
        return { code: s.slice(i + ticks, cursor), end: cursor + ticks };
      }
      cursor += run;
    } else {
      cursor++;
    }
  }
  return null;
}

function renderInline(input) {
  const s = String(input);
  const length = s.length;
  let out = '';
  let i = 0;

  while (i < length) {
    const ch = s[i];

    // Inline code span — its content is literal and never inline-processed.
    if (ch === '`') {
      const span = matchInlineCode(s, i);
      if (span) {
        const code = span.code.replace(/\n/g, ' ');
        out += `<code class="md-inline">${escapeHtml(code)}</code>`;
        i = span.end;
        continue;
      }
      let ticks = 0;
      while (s[i + ticks] === '`') ticks++;
      out += escapeHtml(s.slice(i, i + ticks));
      i += ticks;
      continue;
    }

    // Links render as plain text plus a non-clickable URL span.
    if (ch === '[') {
      const link = matchLink(s, i);
      if (link) {
        out += escapeHtml(link.label).replace(/\n/g, '<br>');
        if (link.safe) out += `<span class="md-url"> (${escapeHtml(link.url)})</span>`;
        i = link.end;
        continue;
      }
    }

    // Single newlines inside paragraphs / list items / blockquotes become <br>.
    if (ch === '\n') {
      out += '<br>';
      i++;
      continue;
    }

    // Backslash escapes for markdown punctuation (e.g. \* or \_).
    if (ch === '\\') {
      const next = s[i + 1];
      if (next === '\n') {
        out += '<br>';
        i += 2;
        continue;
      }
      if (next !== undefined && ESCAPABLE.has(next)) {
        out += escapeHtml(next);
        i += 2;
        continue;
      }
      let j = i + 1;
      while (j < length && !isInlineSpecial(s[j])) j++;
      out += escapeHtml(s.slice(i, j));
      i = j;
      continue;
    }

    if (ch === '*' || ch === '_') {
      const triple = matchTripleEmphasis(s, i);
      if (triple) {
        out += `<strong><em>${renderInline(triple.inner)}</em></strong>`;
        i = triple.end;
        continue;
      }
      const bold = matchBold(s, i);
      if (bold) {
        out += `<strong>${renderInline(bold.inner)}</strong>`;
        i = bold.end;
        continue;
      }
      const italic = matchItalic(s, i);
      if (italic) {
        out += `<em>${renderInline(italic.inner)}</em>`;
        i = italic.end;
        continue;
      }
    }

    // Plain run up to the next special character (escaped as a whole).
    let j = i + 1;
    while (j < length && !isInlineSpecial(s[j])) j++;
    out += escapeHtml(s.slice(i, j));
    i = j;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Block parsing
// ---------------------------------------------------------------------------

function isBlank(line) {
  return /^[ \t]*$/.test(line);
}

function countIndent(raw) {
  // Leading indentation only (spaces/tabs); stops at the first other char.
  let n = 0;
  for (const ch of String(raw)) {
    if (ch === ' ') n += 1;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

function matchFenceOpen(line) {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  const marker = match[1];
  const info = match[2];
  if (marker[0] === '`' && info.includes('`')) return null; // not a valid backtick fence
  const lang = info.trim().split(/\s+/)[0] || '';
  return { char: marker[0], len: marker.length, lang };
}

function matchFenceClose(line, fence) {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (!match) return null;
  if (match[1][0] !== fence.char || match[1].length < fence.len) return null;
  return true;
}

function matchHeading(line) {
  const match = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/.exec(line);
  if (!match) return null;
  let content = match[2] === undefined ? '' : match[2];
  // Optional closing sequence: "## Title ##" -> "Title".
  content = content.replace(/[ \t]+#+[ \t]*$/, '').trim();
  return { level: match[1].length, content };
}

function isHorizontalRule(line) {
  return /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line);
}

function isQuoteLine(line) {
  return /^ {0,3}>/.test(line);
}

function stripQuoteMarker(line) {
  return line.replace(/^ {0,3}> ?/, '');
}

const UNORDERED_ITEM_RE = /^([ \t]*)([-*+])(?:[ \t]+(.*))?$/;
const ORDERED_ITEM_RE = /^([ \t]*)(\d{1,9})[.)](?:[ \t]+(.*))?$/;

function parseListItem(line) {
  let match = UNORDERED_ITEM_RE.exec(line);
  if (match) {
    return { indent: countIndent(match[1]), ordered: false, text: (match[3] || '').trim() };
  }
  match = ORDERED_ITEM_RE.exec(line);
  if (match) {
    return { indent: countIndent(match[1]), ordered: true, text: (match[3] || '').trim() };
  }
  return null;
}

function startsBlock(line) {
  return (
    isBlank(line) ||
    matchFenceOpen(line) !== null ||
    matchHeading(line) !== null ||
    isHorizontalRule(line) ||
    isQuoteLine(line) ||
    parseListItem(line) !== null
  );
}

function resolveLanguage(token) {
  if (!token) return null;
  const key = String(token).toLowerCase();
  const direct = LANGUAGE_ALIASES.get(key);
  if (direct && REGISTERED.has(direct)) return direct;
  if (REGISTERED.has(key)) return key;
  return null;
}

function renderCodeBlock(langToken, code) {
  const lang = String(langToken || '').trim().toLowerCase();
  const dataLang = escapeHtml(lang);
  const canonical = resolveLanguage(lang);
  let body;
  if (canonical) {
    try {
      const highlighted = hljs.highlight(code, { language: canonical, ignoreIllegals: true });
      body = highlighted && typeof highlighted.value === 'string' ? highlighted.value : escapeHtml(code);
    } catch {
      body = escapeHtml(code);
    }
  } else {
    // No language, or an unregistered one: plain escaped text.
    body = escapeHtml(code);
  }
  return `<div class="md-code" data-lang="${dataLang}"><pre><code>${body}</code></pre></div>`;
}

function renderListChildren(children) {
  let html = '';
  let i = 0;
  while (i < children.length) {
    const ordered = children[i].ordered;
    let group = '';
    while (i < children.length && children[i].ordered === ordered) {
      const child = children[i];
      group += `<li>${renderInline(child.textLines.join('\n'))}</li>`;
      i++;
    }
    html += ordered ? `<ol>${group}</ol>` : `<ul>${group}</ul>`;
  }
  return html;
}

function parseList(lines, start) {
  const first = parseListItem(lines[start]);
  if (!first) return { html: '', next: start };
  const baseIndent = first.indent;
  const ordered = first.ordered;
  const items = [];
  let current = null;
  let lastChild = null;
  let i = start;
  let guard = 0;

  while (i < lines.length) {
    if (++guard > lines.length + 10) break;
    const line = lines[i];

    // Blank line: keep the list going only when a matching item or an indented
    // continuation follows. Otherwise the list ends here.
    if (isBlank(line)) {
      let j = i;
      while (j < lines.length && isBlank(lines[j])) j++;
      if (j >= lines.length) break;
      const nextItem = parseListItem(lines[j]);
      if (nextItem && nextItem.indent <= baseIndent + 1 && nextItem.ordered === ordered) {
        i = j;
        continue;
      }
      if (nextItem && nextItem.indent > baseIndent + 1) {
        i = j;
        continue;
      }
      if (!nextItem && countIndent(lines[j]) > baseIndent) {
        i = j;
        continue;
      }
      break;
    }

    const item = parseListItem(line);
    const indent = countIndent(line);

    if (item) {
      if (indent <= baseIndent + 1) {
        // Sibling at the same level. A different marker type starts a new list.
        if (item.ordered !== ordered) break;
        current = { textLines: [item.text], children: [] };
        items.push(current);
        lastChild = null;
        i++;
        continue;
      }
      // One level of nesting. Deeper items flatten into the same child list.
      if (!current) {
        i++;
        continue;
      }
      lastChild = { ordered: item.ordered, indent, textLines: [item.text] };
      current.children.push(lastChild);
      i++;
      continue;
    }

    if (current) {
      const trimmed = line.trim();
      if (lastChild && indent > lastChild.indent) {
        lastChild.textLines.push(trimmed);
        i++;
        continue;
      }
      // Indented continuation, or a lazy continuation that does not begin a
      // new block construct.
      if (indent > baseIndent || !startsBlock(line)) {
        current.textLines.push(trimmed);
        i++;
        continue;
      }
    }
    break;
  }

  if (!items.length) return { html: '', next: start };

  let html = ordered ? '<ol>' : '<ul>';
  for (const item of items) {
    html += `<li>${renderInline(item.textLines.join('\n'))}`;
    if (item.children.length) html += renderListChildren(item.children);
    html += '</li>';
  }
  html += ordered ? '</ol>' : '</ul>';
  return { html, next: i };
}

function renderBlocks(source) {
  const lines = String(source).split('\n');
  let html = '';
  let i = 0;
  let guard = 0;

  while (i < lines.length) {
    // Hard stop against any hypothetical parser bug; never hang the UI.
    if (++guard > lines.length + 10) break;
    const line = lines[i];

    if (isBlank(line)) {
      i++;
      continue;
    }

    // Fenced code block: content is literal, never inline-processed.
    const fence = matchFenceOpen(line);
    if (fence) {
      const start = i + 1;
      let end = start;
      while (end < lines.length && !matchFenceClose(lines[end], fence)) end++;
      const code = lines.slice(start, end).join('\n');
      html += renderCodeBlock(fence.lang, code);
      i = end < lines.length ? end + 1 : lines.length;
      continue;
    }

    // ATX headings #..#### (levels 1-2 -> h3, 3-6 -> h4; class "md-h").
    const heading = matchHeading(line);
    if (heading) {
      const tag = heading.level <= 2 ? 'h3' : 'h4';
      html += `<${tag} class="md-h">${renderInline(heading.content)}</${tag}>`;
      i++;
      continue;
    }

    if (isHorizontalRule(line)) {
      html += '<hr>';
      i++;
      continue;
    }

    // Blockquote: strip "> " and recursively parse the quoted lines.
    if (isQuoteLine(line)) {
      const quoteLines = [];
      while (i < lines.length && isQuoteLine(lines[i])) {
        quoteLines.push(stripQuoteMarker(lines[i]));
        i++;
      }
      html += `<blockquote>${renderBlocks(quoteLines.join('\n'))}</blockquote>`;
      continue;
    }

    // Lists (unordered / ordered, one level of nesting).
    if (parseListItem(line)) {
      const parsed = parseList(lines, i);
      if (parsed.next > i) {
        html += parsed.html;
        i = parsed.next;
        continue;
      }
    }

    // Paragraph: consecutive non-block lines joined with <br>.
    const paragraphLines = [];
    while (i < lines.length && !isBlank(lines[i])) {
      if (paragraphLines.length > 0 && startsBlock(lines[i])) break;
      paragraphLines.push(lines[i].trim());
      i++;
    }
    if (!paragraphLines.length) {
      // Defensive: always make progress even if a construct was misclassified.
      html += `<p>${renderInline(line.trim())}</p>`;
      i++;
      continue;
    }
    html += `<p>${renderInline(paragraphLines.join('\n'))}</p>`;
  }

  return html;
}

/**
 * Render untrusted assistant markdown to a safe HTML string (for innerHTML).
 *
 * @param {unknown} text
 * @returns {string}
 */
export function renderMarkdown(text) {
  let source = '';
  try {
    source = coerceText(text);
  } catch {
    source = '';
  }
  if (!source) return '';
  try {
    return renderBlocks(normalizeSource(source));
  } catch {
    // Worst case: escaped plain text with <br> line breaks. Never throw.
    try {
      return escapeHtml(normalizeSource(source)).replace(/\n/g, '<br>');
    } catch {
      return '';
    }
  }
}
