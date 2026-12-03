/**
 * Changes to elements of an XML part collected per element, then written once in schema order.
 *
 * Several operations of one edit may change one element (a shape's p:spPr gets a new box, a fill
 * and a line; a run's a:rPr a size and a colour). Each asks the PatchSet for the element's patch and
 * records its change; changes that agree merge. Two DIFFERENT operations (by `opName`) that change the
 * same thing apply in the order given: the later one counts, and the set notes it once per pair
 * (`note`). The same operation twice with different values is refused through the set's conflict
 * sink (EditPlan.fail). splices() then writes:
 *   - a patch on an existing element (patchSet.patch): ONE splice replacing that element, its start
 *     tag changed in place (other attributes keep their text and quotes), existing children kept as
 *     written unless removed, replaced or patched, new children inserted in schema order;
 *   - a new child of an element nobody patches (patchSet.ensure): ONE insertion at its schema place,
 *     every other byte of the parent kept.
 * A patch inside a patched element is written by the outer one.
 *
 *   const set = new PatchSet((message, i) => plan.fail(message, i));
 *   const at = { part: 'ppt/slides/slide1.xml', source: doc.source };   the part's text as parsed
 *   const spPr = set.patch(at, spPrElement);
 *   spPr.child('a:xfrm', i)?.child('a:off', i)?.setAttribute('x', '914400', i);
 *   spPr.child('a:solidFill', i, { fresh: true })?.child('a:srgbClr', i)?.setAttribute('val', 'FF0000', i);
 *   set.ensure(at, cSld, 'p:bg', i)?.child('p:bgPr', i);
 *   set.splices()     Map part -> Splice[]
 *
 * Names are canonical ("a:ln", "r:embed"; prefixes in NS of ./xmlOrder.mts); the written name takes
 * the prefix the part binds to that namespace, and declares the canonical one where none is bound.
 * child(name) addresses the FIRST child of that name; for a repeated child patch the element itself.
 * Setting a member of an exclusive choice (a fill, a geometry, a bullet) removes the other members.
 */
import { nameKey, orderFor, rankOf, choiceOf, splitName, type OrderTable, type QName } from './xmlOrder.mts';
import { childElements, type Splice, type XmlElement } from './xmlSpans.mts';
import { patchSplices } from './elementRender.mts';

export type ConflictSink = (message: string, i: number) => void;

export interface AttributeChange extends QName { name: string; value: string | null; i: number }

export type ChildChange =
    | { kind: 'patch'; patch: ElementPatch; i: number }
    | { kind: 'raw'; name: QName & { name: string }; xml: string; i: number }
    | { kind: 'remove'; i: number };

/** A part and its text as parsed (every patch of a part must use the same text). */
export interface PartText { part: string; source: string }

export interface PatchOptions {
    /** Names the element in a refusal ("the line of shape 3 on slide 2"). */
    label?: string;
}

export class ElementPatch {
    readonly set: PatchSet;
    readonly part: string;
    /** The element as parsed; null for one this patch creates. */
    readonly element: XmlElement | null;
    /** The patch of the parent, for a created element. */
    readonly parent: ElementPatch | null;
    readonly name: string;
    readonly uri: string;
    readonly local: string;
    readonly table: OrderTable | undefined;
    readonly label: string;
    /** 'rebuild': one splice replaces the element. 'insert': only new children, inserted in place. */
    mode: 'rebuild' | 'insert';
    readonly attributes = new Map<string, AttributeChange>();
    readonly children = new Map<string, ChildChange>();
    text: { value: string; i: number } | null = null;
    /** The operation that asked for the element to be written from scratch. */
    fresh: number | null = null;

    constructor(init: { set: PatchSet; part: string; element: XmlElement | null; parent: ElementPatch | null; name: string; mode: 'rebuild' | 'insert'; label: string }) {
        this.set = init.set;
        this.part = init.part;
        this.element = init.element;
        this.parent = init.parent;
        this.name = init.name;
        const q = init.element ?? splitName(init.name);
        this.uri = q.uri;
        this.local = q.local;
        this.table = orderFor(q);
        this.mode = init.mode;
        this.label = init.label;
    }

    /** True when this patch or one below it changes something. */
    get changed(): boolean {
        if (this.attributes.size || this.text || this.fresh !== null) return true;
        for (const change of this.children.values()) if (change.kind !== 'patch' || change.patch.changed) return true;
        return false;
    }

    /**
     * True when operations a and b are different operations: they apply in order, the later counts
     * (noted once). False when they are the same operation (or unnamed): that is a conflict.
     */
    #inOrder(what: string, a: number, b: number, value?: string | null): boolean {
        return this.set.inOrder(what.startsWith('<') ? what : `${this.label.split(' of ')[0]} ${what}`, a, b, value);
    }

    #conflict(what: string, a: number, b: number): false {
        const message = a === b
            ? `Operation ${a} sets ${what} of ${this.label} twice, to different values.`
            : `Operations ${Math.min(a, b)} and ${Math.max(a, b)} both change ${what} of ${this.label}, to different values. Make that change in one operation, or in two separate edits.`;
        this.set.conflict(message, Math.max(a, b));
        return false;
    }

    /** Set (value) or remove (null) an attribute; false when another change gave it another value. */
    setAttribute(name: string, value: string | null, i: number): boolean {
        const q = splitName(name);
        const key = nameKey(q.uri, q.local);
        const before = this.attributes.get(key);
        if (before) {
            if (before.value === value) return true;
            if (!this.#inOrder(`"${name}"`, before.i, i, value)) return this.#conflict(`"${name}"`, before.i, i);
            if (i < before.i) return true;
        }
        this.attributes.set(key, { ...q, name, value, i });
        this.mode = 'rebuild';
        return true;
    }

    removeAttribute(name: string, i: number): boolean {
        return this.setAttribute(name, null, i);
    }

    /** The first existing child element of this name (none once the element is written fresh). */
    existingChild(q: { uri: string; local: string }): XmlElement | undefined {
        if (!this.element || this.fresh !== null) return undefined;
        return childElements(this.element).find((c) => c.uri === q.uri && c.local === q.local);
    }

    #checkName(name: string, q: QName): void {
        if (this.table && rankOf(this.table, q.uri, q.local) < 0) {
            throw new Error(`elementPatch: <${name}> is not a child the order table of <${this.name}> knows`);
        }
    }

    /** Make room for choice member `name`: the other members are removed; false when another operation set one. */
    #takeChoice(name: string, q: QName, i: number): boolean {
        const members = this.table ? choiceOf(this.table, q.uri, q.local) : undefined;
        if (!members) return true;
        for (const member of members) {
            if (member === name) continue;
            const m = splitName(member);
            const key = nameKey(m.uri, m.local);
            const change = this.children.get(key);
            if (change && change.kind !== 'remove') {
                if (!this.#inOrder(`<${members.join('> or <')}>`, change.i, i)) return this.#conflict(`<${members.join('> or <')}>`, change.i, i);
                this.children.delete(key);
            }
            if ((!change || change.kind !== 'remove') && this.existingChild(m)) {
                this.children.set(key, { kind: 'remove', i });
                this.mode = 'rebuild';
            }
        }
        return true;
    }

    /**
     * The patch of child `name`: the existing one, or one this patch creates. With fresh the child is
     * written from scratch (its attributes and children dropped). Null when another operation removed
     * or replaced it, or set another member of its choice.
     */
    child(name: string, i: number, options: { fresh?: boolean } = {}): ElementPatch | null {
        const q = splitName(name);
        this.#checkName(name, q);
        const key = nameKey(q.uri, q.local);
        const before = this.children.get(key);
        if (before?.kind === 'patch') return this.#reuse(before.patch, name, i, options.fresh === true);
        if (before) {
            if (!this.#inOrder(`<${name}>`, before.i, i)) return this.#conflict(`<${name}>`, before.i, i) || null;
            this.children.delete(key);
        }
        if (!this.#takeChoice(name, q, i)) return null;
        const existing = this.existingChild(q);
        const patch = existing
            ? this.set.patchOfPart(this.part, existing, { label: `<${name}> of ${this.label}` })
            : new ElementPatch({ set: this.set, part: this.part, element: null, parent: this, name, mode: 'rebuild', label: `<${name}> of ${this.label}` });
        if (options.fresh) patch.makeFresh(i);
        this.children.set(key, { kind: 'patch', patch, i });
        return patch;
    }

    #reuse(patch: ElementPatch, name: string, i: number, fresh: boolean): ElementPatch | null {
        if (!fresh || patch.fresh !== null) return patch;
        const other = patch.firstOperationOtherThan(i);
        if (other !== undefined && !this.#inOrder(`<${name}>`, other, i)) return this.#conflict(`<${name}>`, other, i) || null;
        patch.makeFresh(i);
        return patch;
    }

    /** The lowest operation number other than `i` that changed this patch or one below it. */
    firstOperationOtherThan(i: number): number | undefined {
        const seen: number[] = [];
        for (const a of this.attributes.values()) seen.push(a.i);
        for (const c of this.children.values()) {
            seen.push(c.i);
            if (c.kind === 'patch') seen.push(c.patch.firstOperationOtherThan(i) ?? i);
        }
        if (this.text) seen.push(this.text.i);
        if (this.fresh !== null) seen.push(this.fresh);
        const others = seen.filter((n) => n !== i);
        return others.length ? Math.min(...others) : undefined;
    }

    makeFresh(i: number): void {
        this.fresh = i;
        this.mode = 'rebuild';
    }

    /** Child `name` replaced by (or added as) `xml`, markup written as given with the prefixes in scope. */
    setChild(name: string, xml: string, i: number): boolean {
        const q = splitName(name);
        this.#checkName(name, q);
        const key = nameKey(q.uri, q.local);
        const before = this.children.get(key);
        if (before) {
            if (before.kind === 'raw' && before.xml === xml) return true;
            if (!this.#inOrder(`<${name}>`, before.i, i)) return this.#conflict(`<${name}>`, before.i, i);
            this.children.delete(key);
        }
        if (!this.#takeChoice(name, q, i)) return false;
        if (this.existingChild(q)) this.mode = 'rebuild';
        this.children.set(key, { kind: 'raw', name: { ...q, name }, xml, i });
        return true;
    }

    /** Child `name` removed (nothing to do when there is none). */
    removeChild(name: string, i: number): boolean {
        const q = splitName(name);
        const key = nameKey(q.uri, q.local);
        const before = this.children.get(key);
        if (before) {
            if (before.kind === 'remove') return true;
            if (!this.#inOrder(`<${name}>`, before.i, i)) return this.#conflict(`<${name}>`, before.i, i);
            this.children.delete(key);
        }
        if (!this.existingChild(q)) return true;
        this.children.set(key, { kind: 'remove', i });
        this.mode = 'rebuild';
        return true;
    }

    /** The whole content replaced by plain text (escaped when written). */
    setText(value: string, i: number): boolean {
        if (this.text && this.text.value !== value && !this.#inOrder('the text', this.text.i, i)) return this.#conflict('the text', this.text.i, i);
        const child = [...this.children.values()][0];
        if (child) {
            if (!this.#inOrder('the content', child.i, i)) return this.#conflict('the content', child.i, i);
            this.children.clear();
        }
        this.text = { value, i };
        this.mode = 'rebuild';
        return true;
    }
}

export interface PatchSetOptions {
    /** The name of operation i ("format_text"); two different names on one property apply in order. */
    opName?: (i: number) => string | undefined;
    /** Told once per pair of operations that applied in order on the same property. */
    note?: (sentence: string) => void;
}

export class PatchSet {
    readonly #sink: ConflictSink;
    readonly #options: PatchSetOptions;
    readonly #sources = new Map<string, string>();
    readonly #patches = new Map<XmlElement, ElementPatch>();

    constructor(sink: ConflictSink, options: PatchSetOptions = {}) {
        this.#sink = sink;
        this.#options = options;
    }

    conflict(message: string, i: number): void {
        this.#sink(message, i);
    }

    /** Whether operations a and b are different operations (then the later counts, and that is noted). */
    inOrder(what: string, a: number, b: number, value?: string | null): boolean {
        const first = this.#options.opName?.(Math.min(a, b));
        const later = this.#options.opName?.(Math.max(a, b));
        if (!first || !later || first === later) return false;
        const now = value === undefined ? '' : value === null ? ', now removed' : `, now ${value}`;
        this.#options.note?.(`${later} after ${first} (operations ${Math.min(a, b)} and ${Math.max(a, b)}) on ${what}: applied in order, the later counts${now}.`);
        return true;
    }

    #source(at: PartText): void {
        const known = this.#sources.get(at.part);
        if (known === undefined) this.#sources.set(at.part, at.source);
        else if (known !== at.source) throw new Error(`elementPatch: two different texts for ${at.part}; every patch reads the part as it was before the edit`);
    }

    /** The patch of an existing element of `at.part` (whose text is `at.source`): written as one splice. */
    patch(at: PartText, el: XmlElement, options: PatchOptions = {}): ElementPatch {
        this.#source(at);
        return this.patchOfPart(at.part, el, options);
    }

    /** patch() for a part whose text this set already holds. */
    patchOfPart(part: string, el: XmlElement, options: PatchOptions = {}): ElementPatch {
        if (!this.#sources.has(part)) throw new Error(`elementPatch: no text for ${part}`);
        const known = this.#patches.get(el);
        if (known) {
            known.mode = 'rebuild';
            return known;
        }
        const patch = new ElementPatch({ set: this, part, element: el, parent: null, name: el.name, mode: 'rebuild', label: options.label ?? `<${el.name}> in ${part}` });
        this.#patches.set(el, patch);
        return patch;
    }

    /**
     * Child `name` of an existing element: its patch when it exists, else a new element inserted at its
     * schema place, without rewriting the parent unless something else patches the parent.
     */
    ensure(at: PartText, parent: XmlElement, name: string, i: number, options: PatchOptions = {}): ElementPatch | null {
        this.#source(at);
        let host = this.#patches.get(parent);
        if (!host) {
            host = new ElementPatch({ set: this, part: at.part, element: parent, parent: null, name: parent.name, mode: 'insert', label: options.label ?? `<${parent.name}> in ${at.part}` });
            this.#patches.set(parent, host);
        }
        return host.child(name, i);
    }

    /** The patch registered for an existing element, if any. */
    patchOf(el: XmlElement): ElementPatch | undefined {
        return this.#patches.get(el);
    }

    get size(): number {
        return this.#patches.size;
    }

    /** The splices of every patch, per part (offsets into the part's text as given). */
    splices(): Map<string, Splice[]> {
        const out = new Map<string, Splice[]>();
        for (const [part, source] of this.#sources) {
            const patches = [...this.#patches.values()].filter((p) => p.part === part);
            const list = patchSplices(source, patches, (el) => this.#patches.get(el));
            if (list.length) out.set(part, list);
        }
        return out;
    }
}
