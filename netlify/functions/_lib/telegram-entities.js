// Telegram's Bot API gives formatted text as plain text + an `entities` array
// (offsets/lengths in UTF-16 code units, which line up directly with JS string
// indices) rather than markup. Converting that to HTML here is what lets
// /remind forward bold/italic/quotes etc. instead of flattening them to plain text.
const TAGS = {
  bold: ['<b>', '</b>'],
  italic: ['<i>', '</i>'],
  underline: ['<u>', '</u>'],
  strikethrough: ['<s>', '</s>'],
  spoiler: ['<span class="tg-spoiler">', '</span>'],
  code: ['<code>', '</code>'],
  pre: ['<pre>', '</pre>'],
  blockquote: ['<blockquote>', '</blockquote>'],
  expandable_blockquote: ['<blockquote expandable>', '</blockquote>'],
};

function escapeChar(ch) {
  if (ch === '&') return '&amp;';
  if (ch === '<') return '&lt;';
  if (ch === '>') return '&gt;';
  return ch;
}

function escapeHtml(text) {
  return [...text].map(escapeChar).join('');
}

function escapeAttr(text) {
  return escapeHtml(text).replace(/"/g, '&quot;');
}

// `text` + Telegram's `entities`/`caption_entities` array -> an HTML string
// safe to send with parse_mode: 'HTML'.
function entitiesToHtml(text, entities) {
  if (!text) return '';
  if (!entities || entities.length === 0) return escapeHtml(text);

  const starts = new Map();
  const ends = new Map();
  for (const e of entities) {
    if (!starts.has(e.offset)) starts.set(e.offset, []);
    starts.get(e.offset).push(e);
    const endPos = e.offset + e.length;
    if (!ends.has(endPos)) ends.set(endPos, []);
    ends.get(endPos).push(e);
  }
  for (const list of starts.values()) list.sort((a, b) => b.length - a.length);

  const stack = [];
  let html = '';
  for (let i = 0; i <= text.length; i++) {
    const toClose = ends.get(i);
    if (toClose) {
      for (let j = stack.length - 1; j >= 0; j--) {
        if (toClose.includes(stack[j])) {
          const tag = TAGS[stack[j].type];
          if (tag) html += tag[1];
          else if (stack[j].type === 'text_link') html += '</a>';
          stack.splice(j, 1);
        }
      }
    }
    if (i === text.length) break;
    const toOpen = starts.get(i);
    if (toOpen) {
      for (const e of toOpen) {
        if (e.type === 'text_link') html += `<a href="${escapeAttr(e.url)}">`;
        else if (TAGS[e.type]) html += TAGS[e.type][0];
        stack.push(e);
      }
    }
    html += escapeChar(text[i]);
  }
  return html;
}

module.exports = { entitiesToHtml };
