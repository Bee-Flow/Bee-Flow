// @typecheck strict
/**
 * server/core/markdown — server-side BFM (BeeFlow-Flavored Markdown) converters.
 *
 * `editorSerialization.cjs` is a self-contained esbuild bundle of the SAME
 * client serialization core (agent-hub/src/editor/serialization), so the server
 * and the new editor speak an identical Markdown dialect with zero hand-kept
 * duplication and zero runtime coupling to the frontend source tree.
 *
 *   Regenerate after changing the client serializers:
 *     cd server && npm run build:editor-md
 */
const S = require('./editorSerialization.cjs');

/** @type {Parameters<typeof S.htmlToAst>[1] | null} */
let _DOMParser = null;
function domParser() {
  if (_DOMParser) return _DOMParser;
  const { JSDOM } = require('jsdom');
  _DOMParser = new JSDOM('').window.DOMParser;
  return _DOMParser;
}

/**
 * BFM Markdown → HTML (engine/export-shaped: mermaid base64 div, <img data-*>, etc.).
 * @param {string} md
 */
function markdownToHtml(md) {
  try {
    // A body the author wrote as HTML (an AI often does) is read as HTML: Markdown would show its tags as literal text.
    if (STARTS_WITH_BLOCK_TAG.test(md || '')) return htmlBodyToHtml(md);
    return S.astToHtml(S.markdownToAst(md || ''));
  } catch (e) { return md || ''; }
}

/**
 * HTML written as a page body -> the editor's HTML. Wrapper elements (div, section, ...) carry only styling the
 * editor has no node for, and would swallow their children, so they are dropped and the content stays.
 * @param {string} html
 */
function htmlBodyToHtml(html) {
  const flat = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<\/?(?:div|section|article|header|footer|main|html|body|span|font|center)(?:\s[^>]*)?>/gi, '\n');
  return S.astToHtml(S.htmlToAst(flat, domParser()));
}

const STARTS_WITH_BLOCK_TAG = /^\s*<(?:div|section|article|header|main|h[1-6]|p|ul|ol|table|blockquote|html|body)[\s>]/i;
const ESCAPED_BLOCK_START = /^\s*<p>&lt;(?:div|section|article|header|main|h[1-6]|p|ul|ol|table|blockquote|html|body)[\s&]/i;
const ENTITIES = /** @type {Record<string, string>} */ ({ '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&amp;': '&' });

/**
 * A page body that was stored as the ESCAPED text of an HTML document (a body
 * of HTML went through the Markdown reader, which showed the tags as literal
 * text). Returns the HTML it was meant to be; any other body comes back as is.
 * @param {string} html
 */
function repairEscapedHtml(html) {
  if (typeof html !== 'string' || !ESCAPED_BLOCK_START.test(html)) return html;
  const inner = html.replace(/<\/p>\s*<p>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/^\s*<p>/i, '').replace(/<\/p>\s*$/i, '');
  if (/<[a-z/]/i.test(inner)) return html; // real markup is mixed in: not a plain escaped body
  const decoded = inner.replace(/&(?:lt|gt|quot|amp|#39|#x27);/g, (m) => ENTITIES[m]);
  try { return htmlBodyToHtml(decoded); } catch (e) { return html; }
}

/**
 * HTML → BFM Markdown (token-efficient; understands legacy TipTap node shapes).
 * @param {string} html
 */
function htmlToMarkdown(html) {
  try { return S.astToMarkdown(S.htmlToAst(html || '', domParser())); } catch (e) { return ''; }
}

/**
 * Like htmlToMarkdown, but reports failure instead of silently yielding ''.
 *
 * The lenient version above is right for read paths (a best-effort rendering
 * beats an exception). It is wrong for WRITE paths: persisting its '' would
 * blank a document's Markdown mirror because the parse tripped, which reads as
 * "the user emptied the document" to everything downstream.
 * @param {string} html
 * @returns {{ ok: boolean, md: string | null, error?: unknown }}
 */
function tryHtmlToMarkdown(html) {
  try { return { ok: true, md: S.astToMarkdown(S.htmlToAst(html || '', domParser())) }; }
  catch (e) { return { ok: false, md: null, error: e }; }
}

/**
 * Cheap "is this HTML rather than Markdown?" test.
 * Mirrors the client's contentPipeline.js check so both sides classify a
 * document body the same way.
 */
const HTML_LIKE = /<\/?[a-z][\s\S]*>/i;
/**
 * @param {string} s
 */
function looksLikeHtml(s) { return HTML_LIKE.test(s || ''); }

module.exports = {
  markdownToHtml,
  repairEscapedHtml,
  htmlToMarkdown,
  tryHtmlToMarkdown,
  looksLikeHtml,
  markdownToAst: (/** @type {string} */ md) => S.markdownToAst(md || ''),
  /** HTML → the editor's AST, losslessly for the editor's own HTML (throws on a parse failure). */
  htmlToAst: (/** @type {string} */ html) => S.htmlToAst(html || '', domParser()),
  astToMarkdown: (/** @type {Parameters<typeof S.astToMarkdown>[0]} */ ast) => S.astToMarkdown(ast),
  astToHtml: (/** @type {Parameters<typeof S.astToHtml>[0]} */ ast) => S.astToHtml(ast),
};
