// SPDX-License-Identifier: AGPL-3.0-or-later
// A small, safe Markdown renderer for knowledge articles. It never interprets HTML: the text becomes a tree of plain
// nodes, and the workspace turns that tree into DOM elements with createElement and text nodes, never innerHTML.
// Anything that looks like HTML, such as <script>, stays visible text.
//
// Supported: headings (#, ##, ###), paragraphs, bullet and numbered lists, block quotes, fenced code blocks,
// horizontal rules, **bold**, *italic*, `code` and [links](https://...). Links only go to http, https and mailto.

/**
 * @typedef {{ type: 'text', text: string }
 *   | { type: 'element', tag: string, href?: string, children: MdNode[] }} MdNode
 */

/** @returns {MdNode} */
const el = (tag, children, href) => (href ? { type: 'element', tag, href, children } : { type: 'element', tag, children });
/** @returns {MdNode} */
const text = (t) => ({ type: 'text', text: t });

/** Only absolute http(s) and mailto links; anything else (javascript:, data:, relative) is shown as text. */
export function safeHref(raw) {
  const href = String(raw).trim();
  return /^(https?:\/\/|mailto:)[^\s<>"']+$/i.test(href) ? href : null;
}

/** Inline formatting of one line or paragraph. */
export function parseInline(src) {
  /** @type {MdNode[]} */
  const out = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push(text(buf));
    buf = '';
  };
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    let m;
    if ((m = /^`([^`]+)`/.exec(rest))) {
      flush();
      out.push(el('code', [text(m[1])]));
      i += m[0].length;
    } else if ((m = /^\*\*([^*]+)\*\*/.exec(rest))) {
      flush();
      out.push(el('strong', parseInline(m[1])));
      i += m[0].length;
    } else if ((m = /^\*([^*\s][^*]*)\*/.exec(rest))) {
      flush();
      out.push(el('em', parseInline(m[1])));
      i += m[0].length;
    } else if ((m = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest))) {
      const href = safeHref(m[2]);
      if (href) {
        flush();
        out.push(el('a', parseInline(m[1]), href));
      } else buf += m[0];
      i += m[0].length;
    } else {
      buf += src[i];
      i += 1;
    }
  }
  flush();
  return out;
}

/** Parses Markdown into a list of block nodes. */
export function parseMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  /** @type {MdNode[]} */
  const blocks = [];
  let i = 0;
  const isBlank = (l) => !l.trim();
  const listItem = (l) => /^\s*(?:[-*+]|\d+[.)])\s+/.exec(l);
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i += 1;
      continue;
    }
    let m;
    if (/^```/.test(line)) {
      const code = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      i += 1; // closing fence (or end of text)
      blocks.push(el('pre', [el('code', [text(code.join('\n'))])]));
    } else if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) {
      // Article headings start at h2: the article title is the page's h1.
      blocks.push(el(`h${m[1].length + 1}`, parseInline(m[2].trim())));
      i += 1;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push(el('hr', []));
      i += 1;
    } else if (/^\s*>/.test(line)) {
      const quoted = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push(el('blockquote', parseMarkdown(quoted.join('\n'))));
    } else if ((m = listItem(line))) {
      const ordered = /\d/.test(m[0]);
      const items = [];
      while (i < lines.length && (m = listItem(lines[i])) && /\d/.test(m[0]) === ordered) {
        items.push(el('li', parseInline(lines[i].slice(m[0].length).trim())));
        i += 1;
      }
      blocks.push(el(ordered ? 'ol' : 'ul', items));
    } else {
      const para = [];
      while (i < lines.length && !isBlank(lines[i]) && !/^(```|#{1,3}\s|\s*>)/.test(lines[i]) && !listItem(lines[i])) para.push(lines[i++].trim());
      blocks.push(el('p', parseInline(para.join(' '))));
    }
  }
  return blocks;
}

/** The tags the tree can contain; the DOM builder refuses anything else. */
export const ALLOWED_TAGS = new Set(['h2', 'h3', 'h4', 'p', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr', 'strong', 'em', 'a']);

/**
 * Builds DOM nodes from the tree with the given document (the browser's, or a test double).
 * Only createElement, createTextNode and setAttribute for href/rel/target are used.
 */
export function toDom(nodes, doc) {
  return nodes.map((n) => {
    if (n.type === 'text') return doc.createTextNode(n.text);
    if (!ALLOWED_TAGS.has(n.tag)) return doc.createTextNode('');
    const node = doc.createElement(n.tag);
    if (n.tag === 'a') {
      const href = safeHref(n.href ?? '');
      if (href) node.setAttribute('href', href);
      node.setAttribute('rel', 'noopener noreferrer nofollow');
      node.setAttribute('target', '_blank');
    }
    for (const child of toDom(n.children, doc)) node.append(child);
    return node;
  });
}
