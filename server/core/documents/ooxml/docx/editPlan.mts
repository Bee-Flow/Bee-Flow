/**
 * One edit of a Word or PowerPoint file, planned before anything is written
 * (shared by docx/edit.mts and pptx/edit.mts).
 *
 * Every operation reads the file as it was before this edit, and adds splices
 * on the original text of a part. Text replacements of several operations in
 * one paragraph are combined; an operation that rewrites, removes or replaces a
 * whole paragraph claims it, and a second operation on a claimed paragraph is
 * an error. Changes to one element (attributes, children) go through its patch
 * (patch / ensure, ../elementPatch.mts): several operations merge there and are
 * written once, in schema order; contradicting ones fail the edit.
 *
 * Parts and relationships an operation adds are planned too: addPart and
 * addRelationship give the relationship id at once (so r:embed="rIdN" can be
 * written in a splice of the same edit), and freePartName a name no other part,
 * planned or existing, has. When every operation passed, finish() applies the
 * splices part by part, then the planned parts and relationships, then the
 * other actions; when one failed, nothing is applied.
 *
 * Results are plain data for the worker:
 *   { ok: true, applied: [{ i, op, summary }], warnings: [sentence], notChanged: [{ i, where, text, reason }] }
 *   { ok: false, errors: [{ i?, message }] }      i is the 1-based operation number
 */
import { PatchSet, type ElementPatch, type PartText, type PatchOptions } from '../elementPatch.mts';
import { officeError } from '../errors.mts';
import type { AddPartOptions, OoxmlPackage } from '../package.mts';
import { partKey } from '../partNames.mts';
import { freshRelationshipId, type NewRelationship } from '../rels.mts';
import { replacementSplices, type ParagraphText, type Replacement } from '../runText.mts';
import type { Span, Splice, XmlElement } from '../xmlSpans.mts';

export interface Applied {
    i: number;
    op: string;
    summary: string;
    refs?: string[];
    /**
     * PowerPoint text operations: the paragraphs whose text they change, "s2/7!p3" (paragraph 3 of s2/7). Read by the
     * selection guard only (integrations/officeEditGuards.mts), never shown to the model.
     */
    paragraphs?: string[];
}
export interface NotChanged { i: number; where: string; text: string; reason: string }
export interface EditError { i?: number; message: string }

export type EditResult =
    | { ok: true; applied: Applied[]; warnings: string[]; notChanged: NotChanged[] }
    | { ok: false; errors: EditError[] };

interface ParagraphReplacements {
    part: string;
    source: string;
    pt: ParagraphText;
    items: Array<Replacement & { i: number }>;
}

export class EditPlan {
    readonly splices = new Map<string, Splice[]>();
    readonly claims = new Map<XmlElement, number>();
    readonly replacements = new Map<XmlElement, ParagraphReplacements>();
    readonly applied: Applied[] = [];
    readonly warnings: string[] = [];
    readonly notChanged: NotChanged[] = [];
    readonly errors: EditError[] = [];
    /**
     * Package changes that are not splices (a new part), run by finish() after the splices. The parts and
     * relationships planned with addPart / addRelationship come first, so an id they hold stays theirs.
     */
    readonly actions: Array<(pkg: OoxmlPackage) => void> = [];
    /** The name of each operation by number: two different operations on one property apply in order. */
    readonly opNames = new Map<number, string>();
    /** Element patches of this edit; the same operation contradicting itself fails the edit. */
    readonly patches = new PatchSet((message, i) => this.fail(message, i), { opName: (i) => this.opNames.get(i), note: (sentence) => this.warn(sentence) });
    readonly #reservedIds = new Map<string, Set<string>>();
    readonly #plannedParts = new Set<string>();
    #planned = 0;

    add(part: string, splices: readonly Splice[]): void {
        if (splices.length) this.splices.set(part, [...(this.splices.get(part) ?? []), ...splices]);
    }

    warn(sentence: string): void {
        if (!this.warnings.includes(sentence)) this.warnings.push(sentence);
    }

    /** Claim a whole paragraph (or row, or shape) for operation i; a sentence when another operation has it. */
    claim(el: XmlElement, i: number, label: string): string | null {
        const other = this.claims.get(el) ?? this.replacements.get(el)?.items[0]?.i;
        if (other !== undefined && other !== i) return conflict(other, i, label);
        this.claims.set(el, i);
        return null;
    }

    /**
     * Replace [start, end) of a paragraph's text (in `at.part`) for operation i. Returns null when planned,
     * 'overlap' when an earlier replacement covers part of it, or a conflict sentence.
     */
    replace(at: { part: string; source: string; pt: ParagraphText; where: string }, r: Replacement, i: number): string | 'overlap' | null {
        const { part, source, pt } = at;
        const claimed = this.claims.get(pt.paragraph);
        if (claimed !== undefined) return conflict(claimed, i, at.where);
        const entry = this.replacements.get(pt.paragraph) ?? { part, source, pt, items: [] };
        if (entry.items.some((x) => x.start < r.end && r.start < x.end)) return 'overlap';
        entry.items.push({ ...r, i });
        this.replacements.set(pt.paragraph, entry);
        return null;
    }

    /** The patch of an existing element of `at.part` (text `at.source`), written as one splice by finish(). */
    patch(at: PartText, el: XmlElement, options?: PatchOptions): ElementPatch {
        return this.patches.patch(at, el, options);
    }

    /** Child `name` of `parent`: its patch, or a new element inserted at its schema place. Null after a conflict. */
    ensure(at: PartText, parent: XmlElement, name: string, i: number, options?: PatchOptions): ElementPatch | null {
        return this.patches.ensure(at, parent, name, i, options);
    }

    #plan(action: (pkg: OoxmlPackage) => void): void {
        this.actions.splice(this.#planned, 0, action);
        this.#planned += 1;
    }

    /** A relationship id of `source` that is free now and that no other planned relationship takes. */
    relationshipId(pkg: OoxmlPackage, source: string): string {
        const reserved = this.#reservedIds.get(source) ?? new Set<string>();
        const id = freshRelationshipId([...pkg.relationships(source).map((r) => r.id), ...reserved]);
        reserved.add(id);
        this.#reservedIds.set(source, reserved);
        return id;
    }

    /** A relationship from `source`, added by finish(); its id is known now. */
    addRelationship(pkg: OoxmlPackage, source: string, rel: Omit<NewRelationship, 'id'>): string {
        const id = this.relationshipId(pkg, source);
        this.#plan((p) => { p.addRelationship(source, { ...rel, id }); });
        return id;
    }

    /** A new part (and its relationship), added by finish(); the relationship id is known now. */
    addPart(pkg: OoxmlPackage, name: string, data: string | Buffer, options: AddPartOptions): { partName: string; relationshipId?: string } {
        if (pkg.hasPart(name) || this.#plannedParts.has(partKey(name))) throw officeError('part_exists', name);
        this.#plannedParts.add(partKey(name));
        const rel = options.relationship;
        const relationshipId = rel ? rel.id ?? this.relationshipId(pkg, rel.source) : undefined;
        const relationship = rel && relationshipId ? { ...rel, id: relationshipId } : undefined;
        this.#plan((p) => { p.addPart(name, data, { contentType: options.contentType, relationship }); });
        return relationshipId ? { partName: name, relationshipId } : { partName: name };
    }

    /** `${stem}${n}${extension}` with the lowest n from 1 that no part has or is planned to have. */
    freePartName(pkg: OoxmlPackage, stem: string, extension: string): string {
        for (let n = 1; ; n += 1) {
            const name = `${stem}${n}${extension}`;
            if (!pkg.hasPart(name) && !this.#plannedParts.has(partKey(name))) return name;
        }
    }

    fail(message: string, i?: number): void {
        this.errors.push(i === undefined ? { message } : { i, message });
    }

    result(): EditResult {
        if (this.errors.length) return { ok: false, errors: this.errors };
        return { ok: true, applied: this.applied, warnings: this.warnings, notChanged: this.notChanged };
    }

    /** Every splice of the edit per part: the added ones, the text replacements and the element patches. */
    #allSplices(): Map<string, Splice[]> {
        const all = new Map<string, Splice[]>();
        const put = (part: string, list: readonly Splice[]): void => {
            if (list.length) all.set(part, [...(all.get(part) ?? []), ...list]);
        };
        for (const [part, list] of this.splices) put(part, list);
        for (const entry of this.replacements.values()) put(entry.part, replacementSplices(entry.source, entry.pt, entry.items));
        for (const [part, list] of this.patches.splices()) put(part, list);
        return all;
    }

    /**
     * Check that no two changes of the edit overlap (an element patched inside a paragraph whose text
     * another operation rewrites). False, with the edit failed, when they do; finish() throws instead.
     */
    prepare(): boolean {
        const overlap = overlapIn(this.#allSplices());
        if (overlap) this.fail(overlap);
        return !overlap;
    }

    /** Apply every splice and action to the package; the spans changed per part (offsets into the original text). */
    finish(pkg: OoxmlPackage): Record<string, Span[]> {
        const all = this.#allSplices();
        const overlap = overlapIn(all);
        if (overlap) throw officeError('invalid_splice', overlap);
        const spans: Record<string, Span[]> = {};
        for (const [part, list] of all) {
            pkg.spliceText(part, list);
            spans[part] = list.map((s) => ({ start: s.start, end: s.end }));
        }
        for (const action of this.actions) action(pkg);
        return spans;
    }
}

function overlapIn(all: ReadonlyMap<string, readonly Splice[]>): string | null {
    for (const [part, list] of all) {
        const sorted = [...list].sort((a, b) => a.start - b.start || a.end - b.end);
        for (let k = 1; k < sorted.length; k += 1) {
            if ((sorted[k] as Splice).start < (sorted[k - 1] as Splice).end) {
                return `Two changes in ${part} overlap: one operation changes an element inside text another operation rewrites. Make them in two separate edits.`;
            }
        }
    }
    return null;
}

function conflict(a: number, b: number, label: string): string {
    return `Operations ${Math.min(a, b)} and ${Math.max(a, b)} both change ${label}. Make that change in one operation, or in two separate edits.`;
}

/** The operations of an edit, checked for shape and count; sentences for what is wrong. */
export function operationsOf(args: unknown, maxOps: number): { ops: Array<Record<string, unknown>>; errors: EditError[] } {
    const list = (args && typeof args === 'object' ? (args as { operations?: unknown }).operations : undefined);
    if (!Array.isArray(list) || list.length === 0) return { ops: [], errors: [{ message: 'The edit needs a list of operations.' }] };
    if (maxOps > 0 && list.length > maxOps) return { ops: [], errors: [{ message: `One edit can hold at most ${maxOps} operations; this one has ${list.length}. Split it into smaller edits.` }] };
    const errors: EditError[] = [];
    const ops = list.map((op, n) => {
        if (op && typeof op === 'object' && typeof (op as { op?: unknown }).op === 'string') return op as Record<string, unknown>;
        errors.push({ i: n + 1, message: `Operation ${n + 1} needs an "op" naming what to do.` });
        return {};
    });
    return { ops, errors };
}

/** The acknowledgements an edit carries. */
export function acknowledgements(args: unknown): string[] {
    const list = (args && typeof args === 'object' ? (args as { acknowledge?: unknown }).acknowledge : undefined);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}

/** A string field of an operation, or a sentence saying it is missing. */
export function textField(op: Record<string, unknown>, key: string, i: number, options: { allowEmpty?: boolean } = {}): string | { error: string } {
    const value = op[key];
    if (typeof value === 'string' && (options.allowEmpty || value !== '')) return value;
    return { error: `Operation ${i} (${String(op.op)}) needs "${key}" as ${options.allowEmpty ? 'text' : 'non-empty text'}.` };
}

/** A whole number of at least 1, or a sentence saying it is missing. */
export function countField(op: Record<string, unknown>, key: string, i: number): number | { error: string } {
    const value = typeof op[key] === 'string' && op[key] !== '' ? Number(op[key]) : op[key];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1) return value;
    return { error: `Operation ${i} (${String(op.op)}) needs "${key}" as a number from 1 up.` };
}

/** A short piece of text around [start, end) for a report. */
export function excerpt(text: string, start: number, end: number): string {
    const from = Math.max(0, start - 30);
    const to = Math.min(text.length, end + 30);
    return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`;
}
