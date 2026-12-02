/**
 * Whole-paragraph operations on a Word document: set_paragraph_text,
 * insert_paragraph_after, delete_paragraph. Each returns its splices, or a
 * sentence saying why the paragraph cannot be changed this way; nothing here
 * writes to the package.
 *
 * A paragraph whose text is rewritten keeps its paragraph properties, the
 * properties of its first run with text, and its bookmarks; one that holds a
 * field, hyperlink, content control, tracked change, comment or object is
 * refused, because a rewrite would lose that (replace_text changes words in it).
 */
import { prefixOf, wordRunContent, type Boundary } from '../runText.mts';
import { escapeAttribute, firstChild, insertAt, removeNode, replaceInner, replaceSpan, type Splice, type XmlElement } from '../xmlSpans.mts';
import type { DocxModel, DocxParagraph } from './model.mts';
import { copyWithout, holds, idsOf, NEW_PARAGRAPH_DROP, paragraphMarkProps, RUN_DROP } from './wordCopy.mts';
import { W_NS, wChild, wChildren } from './wordXml.mts';

const HOLDS: Readonly<Record<Exclude<Boundary, 'bookmark'>, string>> = {
    field: 'holds a field (such as a page number, a date or a table of contents)',
    hyperlink: 'holds a hyperlink',
    'content control': 'holds a content control',
    'tracked change': 'holds tracked changes',
    comment: 'has a comment',
    object: 'holds a picture, symbol, footnote reference or other object',
};

const CONTAINER_NAMES: Readonly<Record<string, string>> = {
    body: 'the document', tc: 'its table cell', txbxContent: 'its text box', hdr: 'its header', ftr: 'its footer',
    footnote: 'its footnote', endnote: 'its endnote', comment: 'its comment', sdtContent: 'its content control',
};

function rewriteBlocker(p: DocxParagraph): string | null {
    if (p.fieldBefore || p.fieldAfter || p.pt.pieces.some((x) => x.locked)) return HOLDS.field;
    for (const feature of p.pt.features) if (feature !== 'bookmark') return HOLDS[feature];
    const pPr = wChild(p.el, 'pPr');
    if (pPr && holds(pPr, ['ins', 'del', 'moveFrom', 'moveTo'])) return HOLDS['tracked change'];
    return null;
}

/** A splice that inserts `xml` right after the paragraph's properties (or at the start of its content). */
function afterProperties(source: string, paragraph: XmlElement, ns: string, xml: string): Splice {
    const pPr = firstChild(paragraph, 'pPr', ns);
    if (pPr) return insertAt(pPr.span.end, xml);
    if (paragraph.selfClosing) return replaceInner(source, paragraph, xml);
    return insertAt(paragraph.inner.start, xml);
}

/** Splices that give a paragraph exactly `text` (tabs and line breaks included), or why not. */
export function rewriteParagraph(p: DocxParagraph, text: string): Splice[] | string {
    const blocker = rewriteBlocker(p);
    if (blocker) return `Paragraph ${p.id} ${blocker}, so its text cannot be replaced as a whole. Use replace_text to change words in it.`;
    const source = p.story.doc.source;
    const w = prefixOf(p.el);
    const runs = wChildren(p.el, 'r');
    const host = runs.find((r) => p.pt.pieces.some((x) => x.run === r)) ?? runs[0];
    const content = wordRunContent(w, text);
    if (!host) return text ? [afterProperties(source, p.el, W_NS, `<${w}r>${paragraphMarkProps(source, p.el)}${content}</${w}r>`)] : [];
    if (!text) return runs.map((r) => removeNode(r));
    const rPr = wChild(host, 'rPr');
    const hostSplice = host.selfClosing ? replaceInner(source, host, content) : replaceSpan({ start: rPr ? rPr.span.end : host.inner.start, end: host.inner.end }, content);
    return [hostSplice, ...runs.filter((r) => r !== host).map((r) => removeNode(r))];
}

/** A paragraph style by id or by name (any case); the id, or a sentence listing what exists. */
export function resolveStyle(model: DocxModel, style: string): string | { error: string } {
    const paragraphStyles = [...model.styles.byId.values()].filter((s) => s.type === 'paragraph');
    const found = paragraphStyles.find((s) => s.id === style) ?? paragraphStyles.find((s) => s.name.toLowerCase() === style.toLowerCase() || s.id.toLowerCase() === style.toLowerCase());
    if (found) return found.id;
    const known = paragraphStyles.slice(0, 15).map((s) => s.id).join(', ');
    return { error: `There is no paragraph style "${style}" in this document.${known ? ` Styles it has: ${known}.` : ''}` };
}

function firstTextRun(p: DocxParagraph): XmlElement | undefined {
    return wChildren(p.el, 'r').find((r) => p.pt.pieces.some((x) => x.run === r));
}

function pStyleXml(w: string, styleId: string): string {
    return `<${w}pPr><${w}pStyle ${w}val="${escapeAttribute(styleId)}"/></${w}pPr>`;
}

/** The properties of a paragraph inserted after `p`: the given style, the style that follows p's, or p's own. */
function newParagraphProps(model: DocxModel, p: DocxParagraph, styleId: string | undefined): { pPr: string; rPr: string } {
    const source = p.story.doc.source;
    const w = prefixOf(p.el);
    if (styleId) return { pPr: pStyleXml(w, styleId), rPr: '' };
    const base = p.styleId ?? model.styles.defaultParagraph;
    const next = base ? model.styles.byId.get(base)?.next : undefined;
    if (next && next !== base && model.styles.byId.has(next)) {
        return { pPr: next === model.styles.defaultParagraph ? '' : pStyleXml(w, next), rPr: '' };
    }
    const run = firstTextRun(p);
    return { pPr: copyWithout(source, wChild(p.el, 'pPr'), NEW_PARAGRAPH_DROP), rPr: run ? copyWithout(source, wChild(run, 'rPr'), RUN_DROP) : '' };
}

export function insertParagraphAfter(model: DocxModel, p: DocxParagraph, text: string, styleId: string | undefined): Splice[] | string {
    if (p.fieldAfter) return `Paragraph ${p.id} is part of a table of contents or another field that runs over several paragraphs; insert the new paragraph after another one.`;
    const w = prefixOf(p.el);
    const { pPr, rPr } = newParagraphProps(model, p, styleId);
    const run = text ? `<${w}r>${rPr}${wordRunContent(w, text)}</${w}r>` : '';
    return [{ start: p.el.span.end, end: p.el.span.end, text: `<${w}p>${pPr}${run}</${w}p>` }];
}

function blockSiblings(p: XmlElement): XmlElement[] {
    const parent = p.parent;
    if (!parent) return [p];
    return parent.children.filter((c): c is XmlElement => c.kind === 'element' && c.uri === W_NS && ['p', 'tbl', 'sdt', 'customXml'].includes(c.local));
}

function placeBlocker(p: DocxParagraph): string | null {
    const blocks = blockSiblings(p.el);
    const at = blocks.indexOf(p.el);
    if (blocks.length === 1) return `is the only paragraph in ${CONTAINER_NAMES[p.el.parent?.local ?? ''] ?? 'its container'}`;
    const before = blocks[at - 1];
    const after = blocks[at + 1];
    if (before?.local === 'tbl' && (!after || after.local === 'tbl')) return after ? 'keeps two tables apart' : 'is the paragraph that must follow a table at the end of its container';
    return null;
}

function deleteBlocker(p: DocxParagraph): string | null {
    if (wChild(wChild(p.el, 'pPr'), 'sectPr')) return 'ends a section (it holds the page settings of that section)';
    if (p.fieldBefore || p.fieldAfter) return 'is part of a table of contents or another field that runs over several paragraphs';
    if (p.pt.features.has('comment') || holds(p.el, ['commentReference'])) return 'has a comment';
    if (holds(p.el, ['footnoteReference', 'endnoteReference'])) return 'holds a footnote or endnote reference';
    if (idsOf(p.el, 'bookmarkStart').join() !== idsOf(p.el, 'bookmarkEnd').join()) return 'holds one end of a bookmark that continues in another paragraph';
    return placeBlocker(p);
}

export function deleteParagraph(p: DocxParagraph): Splice[] | string {
    const blocker = deleteBlocker(p);
    return blocker ? `Paragraph ${p.id} ${blocker}, so it cannot be deleted here.` : [removeNode(p.el)];
}
