/**
 * The shared strings part (xl/sharedStrings.xml): read with the streaming walker,
 * appended to without touching an existing entry.
 *
 *   readSharedStrings(text)   the plain text of every <si> (rich-text runs joined, phonetic
 *                             runs left out), and which of them are a single plain <t>
 *   new SharedStringsWriter(draft, part)
 *     .reference(text)        the index to write in a t="s" cell: an existing plain entry with
 *                             exactly this text, else a new entry; counts one more reference
 *     .release()              one reference fewer (a t="s" cell was overwritten)
 *     .flush()                the new entries and the count / uniqueCount attributes spliced in
 */
import { escapeText, walkXml, type XmlElement } from '../xmlSpans.mts';
import { insertChild, setAttribute, type Splice } from '../xmlEdit.mts';
import type { XlsxDraft } from './draft.mts';

export interface SharedStrings {
    items: string[];
    /** Per index: the entry is one plain <t> (no runs), so equal text means an equal entry. */
    plain: boolean[];
}

class SstWalker {
    readonly items: string[] = [];
    readonly plain: boolean[] = [];
    text = '';
    runs = 0;
    inSi = false;

    open(el: XmlElement): void {
        if (el.depth === 1 && el.local === 'si') {
            this.inSi = true;
            this.text = '';
            this.runs = 0;
        } else if (this.inSi && el.depth === 2 && el.local !== 't') {
            this.runs += 1;
        }
    }

    close(el: XmlElement): void {
        if (el.depth !== 1 || el.local !== 'si') return;
        this.items.push(this.text);
        this.plain.push(this.runs === 0);
        this.inSi = false;
    }

    textNode(parent: XmlElement | null, text: string): void {
        if (!this.inSi || !parent || parent.local !== 't') return;
        if (parent.parent?.local === 'rPh') return;
        this.text += text;
    }
}

export function readSharedStrings(text: string, partName?: string): SharedStrings {
    const w = new SstWalker();
    walkXml(text, {
        open: (el) => w.open(el),
        close: (el) => w.close(el),
        node: (n) => {
            if (n.kind === 'text' || n.kind === 'cdata') w.textNode(n.parent, n.text);
        },
    }, { partName });
    return { items: w.items, plain: w.plain };
}

function needsPreserve(text: string): boolean {
    if (!text) return false;
    const first = text[0] as string;
    const last = text[text.length - 1] as string;
    return first === ' ' || last === ' ' || text.includes('\n') || text.includes('\t');
}

/** <t>text</t> with xml:space="preserve" when the text has spaces at either end or line breaks. */
export function tElement(prefix: string, text: string): string {
    const tag = `${prefix}t`;
    const space = needsPreserve(text) ? ' xml:space="preserve"' : '';
    return `<${tag}${space}>${escapeText(text)}</${tag}>`;
}

/** The root element with its final spans, read without keeping a tree of the part. */
function rootElement(source: string, partName: string): XmlElement {
    let root: XmlElement | null = null;
    walkXml(source, { close: (el) => { if (el.depth === 0) root = el; } }, { partName });
    return root as unknown as XmlElement;
}

export class SharedStringsWriter {
    readonly #draft: XlsxDraft;
    readonly part: string;
    #index: Map<string, number> | null = null;
    #items: string[] = [];
    #added: string[] = [];
    #refDelta = 0;

    constructor(draft: XlsxDraft, part: string) {
        this.#draft = draft;
        this.part = part;
    }

    #load(): Map<string, number> {
        if (this.#index) return this.#index;
        const { items, plain } = readSharedStrings(this.#draft.text(this.part), this.part);
        const index = new Map<string, number>();
        items.forEach((text, i) => {
            if (plain[i] && !index.has(text)) index.set(text, i);
        });
        this.#items = items;
        this.#index = index;
        return index;
    }

    /** The plain text of entry `i`, pending entries included. */
    textAt(i: number): string | undefined {
        this.#load();
        return i < this.#items.length ? this.#items[i] : this.#added[i - this.#items.length];
    }

    reference(text: string): number {
        const index = this.#load();
        this.#refDelta += 1;
        const existing = index.get(text);
        if (existing !== undefined) return existing;
        const at = this.#items.length + this.#added.length;
        this.#added.push(text);
        index.set(text, at);
        return at;
    }

    release(): void {
        this.#refDelta -= 1;
    }

    flush(): void {
        if (!this.#added.length && !this.#refDelta) return;
        const source = this.#draft.text(this.part);
        const root = rootElement(source, this.part);
        const prefix = root.prefix ? `${root.prefix}:` : '';
        const splices: Splice[] = [];
        if (this.#added.length) {
            const xml = this.#added.map((text) => `<${prefix}si>${tElement(prefix, text)}</${prefix}si>`).join('');
            splices.push(insertChild(source, root, xml, 'end'));
        }
        const count = root.attributes.find((a) => a.name === 'count');
        if (count && this.#refDelta) splices.push(setAttribute(source, root, 'count', String(Math.max(0, Number(count.value) + this.#refDelta))));
        const unique = root.attributes.find((a) => a.name === 'uniqueCount');
        if (unique && this.#added.length) splices.push(setAttribute(source, root, 'uniqueCount', String(Number(unique.value) + this.#added.length)));
        this.#draft.splice(this.part, splices);
        this.#added = [];
        this.#refDelta = 0;
        this.#index = null;
    }
}
