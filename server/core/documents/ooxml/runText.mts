/**
 * The text of one paragraph as a reader sees it, mapped back to the run elements
 * that hold it, and replacements of spans of that text written as splices that
 * leave every run property untouched.
 *
 *   readParagraph(p, 'word' | 'drawing', fields?)   ParagraphText: the text and its pieces
 *     word     w:p with w:r / w:t (xml:space kept), w:tab, w:br, w:cr, w:noBreakHyphen;
 *              w:delText, w:instrText and text hidden by w:vanish are not part of the text
 *     drawing  a:p with a:r / a:t, a:br and a:fld (slides, notes, table cells)
 *   blockedBy(pt, start, end)                       why a span cannot change, or null
 *   replacementSplices(source, pt, replacements)    the splices for several replacements
 *
 * A replacement goes into the first run it covers, with that run's properties;
 * the covered text of the other runs is cut, and a run left with nothing is
 * removed. A span that crosses the edge of a field, hyperlink, content control,
 * tracked insertion or deletion, bookmark, comment range or embedded object is
 * reported (blockedBy), never changed; text inside a field result is never
 * changed either, because the application computes it. Search over this text is
 * docx/replaceText.mts (findAll).
 *
 * A Word field can start in one paragraph and end in a later one (a table of
 * contents does); pass one FieldTracker to every paragraph of a part, in order.
 */
import {
    escapeText, firstChild, getAttribute, getAttributeNS, removeNode, replaceInner, replaceNode, setAttribute,
    sliceOf, stripInvalidXmlChars, textContent, type Splice, type XmlElement,
} from './xmlSpans.mts';

export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export type Dialect = 'word' | 'drawing';
export type Boundary = 'field' | 'hyperlink' | 'content control' | 'tracked change' | 'bookmark' | 'comment' | 'object';

export interface TextPiece {
    /** The text this element shows ('\t' for a tab, '\n' for a line break). */
    text: string;
    /** 'text' for w:t / a:t, 'char' for an element that stands for one character. */
    kind: 'text' | 'char';
    node: XmlElement;
    /** The w:r / a:r / a:fld holding it; an a:br is its own run. */
    run: XmlElement;
    /** Offset of the piece in the paragraph text. */
    start: number;
    /** The edge crossed between the previous piece and this one. */
    before: Boundary | null;
    /** Why this piece can never change (text of a field result). */
    locked: Boundary | null;
    /** The hyperlink relationship id of a DrawingML run ('' for a link without one), null when none. */
    link: string | null;
}

export interface ParagraphText {
    paragraph: XmlElement;
    dialect: Dialect;
    text: string;
    pieces: TextPiece[];
    /** Per run: its content elements that are not pieces (properties not counted). */
    runOthers: Map<XmlElement, number>;
    /** Every kind of edge the paragraph holds (a rewrite of the whole paragraph would lose them). */
    features: Set<Boundary>;
}

export interface Replacement {
    start: number;
    end: number;
    text: string;
}

/** Complex fields (w:fldChar begin / separate / end) open across paragraphs. */
export class FieldTracker {
    readonly frames: Array<{ instruction: string; result: boolean }> = [];
    /** The first word of each field instruction seen ("PAGE", "TOC", "MERGEFIELD"). */
    readonly instructions: string[] = [];

    char(type: string | undefined): void {
        if (type === 'begin') this.frames.push({ instruction: '', result: false });
        const top = this.frames[this.frames.length - 1];
        if (type === 'separate' && top) top.result = true;
        if (type === 'end' && top) {
            this.frames.pop();
            this.instructions.push(fieldName(top.instruction));
        }
    }

    instruction(text: string): void {
        const top = this.frames[this.frames.length - 1];
        if (top) top.instruction += text;
    }

    /** Inside the instruction part of a field: nothing there is shown. */
    get hidden(): boolean {
        return this.frames.some((f) => !f.result);
    }

    get inField(): boolean {
        return this.frames.length > 0;
    }
}

/** The field type: the first word of an instruction, upper case. */
export function fieldName(instruction: string): string {
    const trimmed = instruction.trim();
    let end = 0;
    while (end < trimmed.length && trimmed[end] !== ' ' && trimmed[end] !== '\t' && trimmed[end] !== '\\') end += 1;
    return trimmed.slice(0, end).toUpperCase();
}

class Builder {
    text = '';
    readonly pieces: TextPiece[] = [];
    readonly runOthers = new Map<XmlElement, number>();
    readonly features = new Set<Boundary>();
    readonly locks: Boundary[] = [];
    pending: Boundary | null = null;

    mark(edge: Boundary): void {
        this.features.add(edge);
        if (!this.pending) this.pending = edge;
    }

    other(run: XmlElement): void {
        this.runOthers.set(run, (this.runOthers.get(run) ?? 0) + 1);
    }

    piece(at: Pick<TextPiece, 'text' | 'kind' | 'node' | 'run' | 'link' | 'locked'>): void {
        const { text, kind, node, run, link } = at;
        const lock = at.locked ?? this.locks[this.locks.length - 1] ?? null;
        const prev = this.pieces[this.pieces.length - 1];
        let before = this.pending;
        if (!before && prev && prev.link !== link) before = 'hyperlink';
        if (!before && prev && prev.locked !== lock) before = lock ?? prev.locked;
        this.pending = null;
        if (!this.runOthers.has(run)) this.runOthers.set(run, 0);
        this.pieces.push({ text, kind, node, run, start: this.text.length, before, locked: lock, link });
        this.text += text;
    }
}

const WORD_CONTAINERS: ReadonlyMap<string, Boundary> = new Map([
    ['hyperlink', 'hyperlink'], ['ins', 'tracked change'], ['moveTo', 'tracked change'], ['smartTag', 'content control'],
    ['customXml', 'content control'], ['fldSimple', 'field'], ['sdt', 'content control'],
]);
const WORD_MARKERS: ReadonlyMap<string, Boundary> = new Map([
    ['bookmarkStart', 'bookmark'], ['bookmarkEnd', 'bookmark'], ['commentRangeStart', 'comment'], ['commentRangeEnd', 'comment'],
    ['del', 'tracked change'], ['moveFrom', 'tracked change'],
]);
const WORD_CHARS: ReadonlyMap<string, string> = new Map([['tab', '\t'], ['ptab', '\t'], ['cr', '\n'], ['noBreakHyphen', '\u2011']]);
const WORD_SILENT = new Set(['lastRenderedPageBreak', 'softHyphen', 'delText', 'delInstrText']);

function isOn(el: XmlElement | undefined): boolean {
    if (!el) return false;
    const val = getAttributeNS(el, W_NS, 'val')?.value;
    return val === undefined || !['false', '0', 'off'].includes(val);
}

function wordRunHidden(run: XmlElement): boolean {
    const rPr = firstChild(run, 'rPr', W_NS);
    return Boolean(rPr && isOn(firstChild(rPr, 'vanish', W_NS)));
}

/** The character a run element stands for; undefined for anything else (a page or column break too). */
function wordChar(el: XmlElement, local: string): string | undefined {
    if (local !== 'br') return WORD_CHARS.get(local);
    return ['page', 'column'].includes(getAttributeNS(el, W_NS, 'type')?.value ?? '') ? undefined : '\n';
}

/** The text a run element shows: a string (maybe empty), or null when it is no text at all. */
function wordShown(child: XmlElement, local: string, fields: FieldTracker): string | null | undefined {
    if (local === 'fldChar') fields.char(getAttributeNS(child, W_NS, 'fldCharType')?.value);
    if (local === 'instrText') fields.instruction(textContent(child));
    if (local === 'fldChar' || local === 'instrText' || WORD_SILENT.has(local)) return null;
    return local === 't' ? textContent(child) : wordChar(child, local);
}

function wordRunChild(b: Builder, run: XmlElement, child: XmlElement, fields: FieldTracker, hidden: boolean): void {
    const local = child.uri === W_NS ? child.local : '';
    const text = wordShown(child, local, fields);
    if (local === 'fldChar') b.mark('field');
    if (text === undefined) b.mark('object');
    if (text && !hidden && !fields.hidden) b.piece({ text, kind: local === 't' ? 'text' : 'char', node: child, run, link: null, locked: fields.inField ? 'field' : null });
    else b.other(run);
}

function walkWordRun(b: Builder, run: XmlElement, fields: FieldTracker): void {
    const hidden = wordRunHidden(run);
    if (hidden) b.mark('object');
    if (!b.runOthers.has(run)) b.runOthers.set(run, 0);
    for (const child of run.children) {
        if (child.kind !== 'element' || (child.uri === W_NS && child.local === 'rPr')) continue;
        wordRunChild(b, run, child, fields, hidden);
    }
    if (hidden) b.mark('object');
}

function walkWordContent(b: Builder, el: XmlElement, fields: FieldTracker): void {
    for (const child of el.children) {
        if (child.kind !== 'element') continue;
        const local = child.uri === W_NS ? child.local : '';
        if (local === 'pPr' || local === 'proofErr') continue;
        if (local === 'r') {
            walkWordRun(b, child, fields);
            continue;
        }
        const container = WORD_CONTAINERS.get(local);
        if (!container) {
            b.mark(WORD_MARKERS.get(local) ?? 'object');
            continue;
        }
        b.mark(container);
        if (local === 'fldSimple') {
            fields.instructions.push(fieldName(getAttributeNS(child, W_NS, 'instr')?.value ?? ''));
            b.locks.push('field');
        }
        const content = local === 'sdt' ? firstChild(child, 'sdtContent', W_NS) : child;
        if (content) walkWordContent(b, content, fields);
        if (local === 'fldSimple') b.locks.pop();
        b.mark(container);
    }
}

function drawingLink(run: XmlElement): string | null {
    const rPr = firstChild(run, 'rPr', A_NS);
    const click = rPr ? firstChild(rPr, 'hlinkClick', A_NS) : undefined;
    return click ? getAttributeNS(click, R_NS, 'id')?.value ?? '' : null;
}

function drawingRun(b: Builder, run: XmlElement, locked: Boundary | null): void {
    const t = firstChild(run, 't', A_NS);
    const text = t ? textContent(t) : '';
    if (t && text) b.piece({ text, kind: 'text', node: t, run, link: locked ? null : drawingLink(run), locked });
    else b.other(run);
    for (const child of run.children) {
        if (child.kind === 'element' && !(child.uri === A_NS && ['rPr', 'pPr', 't'].includes(child.local))) {
            b.other(run);
            b.mark('object');
        }
    }
}

function walkDrawing(b: Builder, p: XmlElement): void {
    for (const child of p.children) {
        if (child.kind !== 'element') continue;
        const local = child.uri === A_NS ? child.local : '';
        if (local === 'pPr' || local === 'endParaRPr') continue;
        if (local === 'r') drawingRun(b, child, null);
        else if (local === 'br') b.piece({ text: '\n', kind: 'char', node: child, run: child, link: drawingLink(child), locked: null });
        else if (local === 'fld') {
            b.mark('field');
            drawingRun(b, child, 'field');
            b.mark('field');
        } else b.mark('object');
    }
}

/** The text of a paragraph and the pieces that hold it. */
export function readParagraph(paragraph: XmlElement, dialect: Dialect, fields: FieldTracker = new FieldTracker()): ParagraphText {
    const b = new Builder();
    if (dialect === 'word') {
        walkWordContent(b, paragraph, fields);
    } else {
        walkDrawing(b, paragraph);
    }
    return { paragraph, dialect, text: b.text, pieces: b.pieces, runOthers: b.runOthers, features: b.features };
}

function covered(pt: ParagraphText, start: number, end: number): number[] {
    const out: number[] = [];
    pt.pieces.forEach((p, i) => {
        if (p.start < end && p.start + p.text.length > start) out.push(i);
    });
    return out;
}

/** Why the span [start, end) of the paragraph text cannot be replaced, or null when it can. */
export function blockedBy(pt: ParagraphText, start: number, end: number): Boundary | null {
    const indexes = covered(pt, start, end);
    for (const i of indexes) {
        const locked = (pt.pieces[i] as TextPiece).locked;
        if (locked) return locked;
    }
    for (const i of indexes.slice(1)) {
        const before = (pt.pieces[i] as TextPiece).before;
        if (before) return before;
    }
    return indexes.length ? null : 'object';
}

/** The prefix of an element's name, with its colon ('' when it has none). */
export function prefixOf(el: XmlElement): string {
    return el.prefix ? `${el.prefix}:` : '';
}

function needsPreserve(text: string): boolean {
    return text !== text.trim() || text.includes('  ');
}

/** Word run content for `text`: w:t pieces with w:tab and w:br for tabs and line breaks. */
export function wordRunContent(prefix: string, text: string): string {
    let out = '';
    let segment = '';
    const flush = (): void => {
        if (segment) out += `<${prefix}t${needsPreserve(segment) ? ' xml:space="preserve"' : ''}>${escapeText(segment)}</${prefix}t>`;
        segment = '';
    };
    for (const ch of stripInvalidXmlChars(text)) {
        if (ch !== '\n' && ch !== '\t') {
            segment += ch;
            continue;
        }
        flush();
        out += `<${prefix}${ch === '\n' ? 'br' : 'tab'}/>`;
    }
    flush();
    return out;
}

/** DrawingML runs for `text` with the run properties `rPrXml` ('' for none); a:br for line breaks. */
export function drawingRuns(prefix: string, rPrXml: string, text: string): string {
    return stripInvalidXmlChars(text).split('\n')
        .map((line) => (line ? `<${prefix}r>${rPrXml}<${prefix}t>${escapeText(line)}</${prefix}t></${prefix}r>` : ''))
        .join(`<${prefix}br>${rPrXml}</${prefix}br>`);
}

function wordTextSplices(source: string, t: XmlElement, text: string): Splice[] {
    if (text.includes('\n') || text.includes('\t')) return [replaceNode(t, wordRunContent(prefixOf(t), text))];
    const splices = [replaceInner(source, t, escapeText(stripInvalidXmlChars(text)))];
    if (needsPreserve(text) && getAttribute(t, 'xml:space')?.value !== 'preserve') splices.unshift(setAttribute(source, t, 'xml:space', 'preserve'));
    return splices;
}

function drawingProps(source: string, run: XmlElement): string {
    const rPr = firstChild(run, 'rPr', A_NS);
    return rPr ? sliceOf(source, rPr.span) : '';
}

function rewrite(source: string, pt: ParagraphText, piece: TextPiece, text: string): Splice[] {
    if (pt.dialect === 'word') {
        return piece.kind === 'text' ? wordTextSplices(source, piece.node, text) : [replaceNode(piece.node, wordRunContent(prefixOf(piece.node), text))];
    }
    if (piece.kind === 'char' || text.includes('\n')) return [replaceNode(piece.run, drawingRuns(prefixOf(piece.run), drawingProps(source, piece.run), text))];
    return [replaceInner(source, piece.node, escapeText(stripInvalidXmlChars(text)))];
}

type Cut = { from: number; to: number; insert: string };

function newTexts(pt: ParagraphText, replacements: readonly Replacement[]): Map<number, string> {
    const cuts = new Map<number, Cut[]>();
    for (const r of [...replacements].sort((a, b) => a.start - b.start)) {
        covered(pt, r.start, r.end).forEach((i, n) => {
            const p = pt.pieces[i] as TextPiece;
            const cut = { from: Math.max(r.start - p.start, 0), to: Math.min(r.end - p.start, p.text.length), insert: n === 0 ? r.text : '' };
            cuts.set(i, [...(cuts.get(i) ?? []), cut]);
        });
    }
    const out = new Map<number, string>();
    for (const [i, list] of cuts) {
        const original = (pt.pieces[i] as TextPiece).text;
        let text = '';
        let at = 0;
        for (const c of list) {
            text += original.slice(at, c.from) + c.insert;
            at = c.to;
        }
        out.set(i, text + original.slice(at));
    }
    return out;
}

/**
 * Splices for replacements of spans of a paragraph's text (offsets into pt.text, not
 * overlapping, each one checked with blockedBy first).
 */
export function replacementSplices(source: string, pt: ParagraphText, replacements: readonly Replacement[]): Splice[] {
    const texts = newTexts(pt, replacements);
    const emptied = (run: XmlElement): boolean => pt.runOthers.get(run) === 0
        && pt.pieces.every((p, i) => p.run !== run || texts.get(i) === '');
    const removedRuns = new Set<XmlElement>();
    const splices: Splice[] = [];
    for (const [i, text] of texts) {
        const piece = pt.pieces[i] as TextPiece;
        if (text === piece.text) continue;
        if (text === '' && emptied(piece.run)) {
            if (!removedRuns.has(piece.run)) splices.push(removeNode(piece.run));
            removedRuns.add(piece.run);
        } else if (text === '' && (pt.dialect === 'word' || piece.kind === 'char')) {
            splices.push(removeNode(piece.node));
        } else {
            splices.push(...rewrite(source, pt, piece, text));
        }
    }
    return splices;
}
