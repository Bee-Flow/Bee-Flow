/**
 * The styles part (xl/styles.xml), read and extended append-only: an existing
 * font, fill, border, number format or cell format (xf) is never changed or
 * renumbered, because every cell that names its index keeps meaning the same. A
 * new entry that equals an existing one (same element, attributes and children,
 * prefixes ignored) is not added again; the existing index is used.
 *
 *   const book = new StylesBook(draft, part)
 *   book.xf(i)                     { attrs, el } of cellXfs entry i (0 when out of range)
 *   book.numFmtCode(id)            the format code of a number format id
 *   book.ensureNumFmt(code)        the id for a code (built-in, existing or new)
 *   book.ensure('font' | 'fill' | 'border' | 'xf' | 'dxf', xml)   the index of an equal entry, else a
 *                                  new one appended (and the container's count updated)
 *   book.entryXml(kind, i)         the raw XML of entry i, for deriving a new one from it
 */
import { attributeValue, childElements, firstChild, parseXml, type XmlElement } from '../xmlSpans.mts';
import { insertChild, setAttribute, type Splice } from '../xmlEdit.mts';
import { escapeAttribute } from '../xmlEscape.mts';
import type { XlsxDraft } from './draft.mts';
import { BUILTIN_NUMBER_FORMATS, builtinIdOf } from './numFmt.mts';
import { insertInOrder } from './xmlOrder.mts';

export type StyleKind = 'font' | 'fill' | 'border' | 'xf' | 'dxf';

const CONTAINER: Readonly<Record<StyleKind, string>> = { font: 'fonts', fill: 'fills', border: 'borders', xf: 'cellXfs', dxf: 'dxfs' };

/** The children of <styleSheet> in schema order. */
const STYLESHEET_ORDER = ['numFmts', 'fonts', 'fills', 'borders', 'cellStyleXfs', 'cellXfs', 'cellStyles', 'dxfs', 'tableStyles', 'colors', 'extLst'];

/** A comparable form of an element: local names, sorted attributes, children in order. */
export function canonical(el: XmlElement): string {
    const attrs = el.attributes
        .filter((a) => a.prefix !== 'xmlns' && a.name !== 'xmlns')
        .map((a) => `${a.local}=${a.value}`)
        .sort()
        .join(' ');
    const kids = el.children.map((c) => (c.kind === 'element' ? canonical(c) : c.kind === 'text' ? c.text.trim() : '')).join('');
    return `<${el.local} ${attrs}>${kids}</${el.local}>`;
}

/** The canonical form of generated XML (its prefix, when any, bound to a placeholder namespace). */
function canonicalOfXml(xml: string, prefix: string): string {
    if (!prefix) return canonical(parseXml(xml).root);
    const root = parseXml(`<wrap xmlns:${prefix.slice(0, -1)}="urn:styles">${xml}</wrap>`).root;
    return canonical(firstChild(root) as XmlElement);
}

export class StylesBook {
    readonly #draft: XlsxDraft;
    readonly part: string;
    /** canonical form -> index, per kind (built on first use, kept up to date by ensure). */
    readonly #known = new Map<StyleKind, Map<string, number>>();

    constructor(draft: XlsxDraft, part: string) {
        this.#draft = draft;
        this.part = part;
    }

    /** The current text of the styles part. */
    get source(): string {
        return this.#draft.text(this.part);
    }

    get root(): XmlElement {
        return this.#draft.xml(this.part).root;
    }

    get prefix(): string {
        return this.root.prefix ? `${this.root.prefix}:` : '';
    }

    entries(kind: StyleKind): XmlElement[] {
        const container = firstChild(this.root, CONTAINER[kind]);
        return container ? childElements(container, kind) : [];
    }

    count(kind: StyleKind): number {
        return this.entries(kind).length;
    }

    entryXml(kind: StyleKind, index: number): string | null {
        const el = this.entries(kind)[index];
        return el ? this.#draft.text(this.part).slice(el.span.start, el.span.end) : null;
    }

    /** The cellXfs entry at `index` (entry 0 for an index the file does not have). */
    xf(index: number): XmlElement | null {
        const list = this.entries('xf');
        return list[index] ?? list[0] ?? null;
    }

    numFmtCode(id: number): string | undefined {
        const numFmts = firstChild(this.root, 'numFmts');
        const custom = numFmts ? childElements(numFmts, 'numFmt').find((el) => Number(attributeValue(el, 'numFmtId')) === id) : undefined;
        return custom ? attributeValue(custom, 'formatCode') : BUILTIN_NUMBER_FORMATS[id];
    }

    /** The number format id of the cell format at `xfIndex`. */
    xfNumFmt(xfIndex: number): { id: number; code: string | undefined } {
        const el = this.xf(xfIndex);
        const id = Number((el && attributeValue(el, 'numFmtId')) ?? 0);
        return { id, code: this.numFmtCode(id) };
    }

    ensureNumFmt(code: string): number {
        const builtin = builtinIdOf(code);
        if (builtin !== undefined) return builtin;
        const numFmts = firstChild(this.root, 'numFmts');
        const list = numFmts ? childElements(numFmts, 'numFmt') : [];
        const same = list.find((el) => attributeValue(el, 'formatCode') === code);
        if (same) return Number(attributeValue(same, 'numFmtId'));
        const id = Math.max(163, ...list.map((el) => Number(attributeValue(el, 'numFmtId') ?? 0))) + 1;
        this.#append('numFmts', `<${this.prefix}numFmt numFmtId="${id}" formatCode="${escapeAttribute(code)}"/>`);
        return id;
    }

    #knownOf(kind: StyleKind): Map<string, number> {
        let map = this.#known.get(kind);
        if (map) return map;
        map = new Map();
        this.entries(kind).forEach((el, i) => {
            const key = canonical(el);
            if (!(map as Map<string, number>).has(key)) (map as Map<string, number>).set(key, i);
        });
        this.#known.set(kind, map);
        return map;
    }

    /** The index of an entry equal to `xml`, appending it when there is none. */
    ensure(kind: StyleKind, xml: string): number {
        const key = canonicalOfXml(xml, this.prefix);
        const known = this.#knownOf(kind);
        const existing = known.get(key);
        if (existing !== undefined) return existing;
        const index = this.count(kind);
        this.#append(CONTAINER[kind], xml);
        known.set(key, index);
        return index;
    }

    /** `xml` added as the last child of the container (created in schema order when missing); count updated. */
    #append(container: string, xml: string): void {
        const doc = this.#draft.xml(this.part);
        const el = firstChild(doc.root, container);
        if (!el) {
            const wrapped = `<${this.prefix}${container} count="1">${xml}</${this.prefix}${container}>`;
            this.#draft.splice(this.part, [insertInOrder(doc.source, doc.root, container, wrapped, STYLESHEET_ORDER)]);
            return;
        }
        const splices: Splice[] = [insertChild(doc.source, el, xml, 'end')];
        if (attributeValue(el, 'count') !== undefined) splices.push(setAttribute(doc.source, el, 'count', String(childElements(el).length + 1)));
        this.#draft.splice(this.part, splices);
    }
}
