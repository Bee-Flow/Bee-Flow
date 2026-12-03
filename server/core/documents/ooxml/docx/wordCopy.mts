/**
 * Copies of Word property elements for new content (a new paragraph, a new
 * table row): the source text of an element with the parts that must not be
 * repeated left out, such as a section break, a tracked-change marker or a
 * vertical merge.
 */
import { applySplices, descendants, getAttributeNS, removeNode, sliceOf, type Splice, type XmlElement } from '../xmlSpans.mts';
import { W14_NS, W_NS, wChild } from './wordXml.mts';

/** Paragraph properties: no section break, no tracked change of the paragraph or its mark. */
export const PARAGRAPH_DROP: ReadonlySet<string> = new Set(['sectPr', 'pPrChange', 'ins', 'del', 'moveFrom', 'moveTo', 'rPrChange']);
/** A new paragraph copied from its neighbour: as PARAGRAPH_DROP, and no page break before it. */
export const NEW_PARAGRAPH_DROP: ReadonlySet<string> = new Set([...PARAGRAPH_DROP, 'pageBreakBefore']);
/** Run properties: no tracked formatting change. */
export const RUN_DROP: ReadonlySet<string> = new Set(['rPrChange', 'ins', 'del', 'moveFrom', 'moveTo']);
/** Row properties: no tracked row insertion or deletion. */
export const ROW_DROP: ReadonlySet<string> = new Set(['ins', 'del', 'trPrChange', 'tblPrExChange']);
/** Cell properties: no vertical merge with the row above, no tracked cell change. */
export const CELL_DROP: ReadonlySet<string> = new Set(['vMerge', 'tcPrChange', 'cellIns', 'cellDel', 'cellMerge']);

/** The source text of `el` with every w: descendant named in `drop` removed ('' when `el` is undefined). */
export function copyWithout(source: string, el: XmlElement | undefined, drop: ReadonlySet<string>): string {
    if (!el) return '';
    const splices: Splice[] = [];
    let removedUntil = -1;
    for (const d of descendants(el, undefined, W_NS)) {
        if (d.span.start < removedUntil || !drop.has(d.local)) continue;
        splices.push(removeNode(d));
        removedUntil = d.span.end;
    }
    const shifted = splices.map((s) => ({ start: s.start - el.span.start, end: s.end - el.span.start, text: s.text }));
    return applySplices(sliceOf(source, el.span), shifted);
}

/** A start tag rebuilt from its attributes without the w14 paragraph and text ids (they must stay unique). */
export function startTagWithoutIds(source: string, el: XmlElement): string {
    const kept = el.attributes.filter((a) => !(a.uri === W14_NS && (a.local === 'paraId' || a.local === 'textId')));
    return `<${el.name}${kept.map((a) => ` ${sliceOf(source, a.span)}`).join('')}>`;
}

/** The run properties for text typed into an empty paragraph: its paragraph mark's, cleaned. */
export function paragraphMarkProps(source: string, p: XmlElement): string {
    return copyWithout(source, wChild(wChild(p, 'pPr'), 'rPr'), RUN_DROP);
}

/** True when the element holds a w: descendant with one of these names. */
export function holds(el: XmlElement, locals: readonly string[]): boolean {
    for (const d of descendants(el, undefined, W_NS)) if (locals.includes(d.local)) return true;
    return false;
}

/** The w:id of each w: descendant with this name, sorted. */
export function idsOf(el: XmlElement, local: string): string[] {
    const out: string[] = [];
    for (const d of descendants(el, local, W_NS)) out.push(getAttributeNS(d, W_NS, 'id')?.value ?? '');
    return out.sort();
}
