/**
 * One edit of a Word or PowerPoint file, planned before anything is written
 * (shared by docx/edit.mts and pptx/edit.mts).
 *
 * Every operation reads the file as it was before this edit, and adds splices
 * on the original text of a part. Text replacements of several operations in
 * one paragraph are combined; an operation that rewrites, removes or replaces a
 * whole paragraph claims it, and a second operation on a claimed paragraph is
 * an error. When every operation passed, finish() applies the splices part by
 * part and then the actions (a part to add); when one failed, nothing is applied.
 *
 * Results are plain data for the worker:
 *   { ok: true, applied: [{ i, op, summary }], warnings: [sentence], notChanged: [{ i, where, text, reason }] }
 *   { ok: false, errors: [{ i?, message }] }      i is the 1-based operation number
 */
import type { OoxmlPackage } from '../package.mts';
import { replacementSplices, type ParagraphText, type Replacement } from '../runText.mts';
import type { Span, Splice, XmlElement } from '../xmlSpans.mts';

export interface Applied { i: number; op: string; summary: string }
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
    /** Package changes that are not splices (a new part), run by finish() after the splices. */
    readonly actions: Array<(pkg: OoxmlPackage) => void> = [];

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

    fail(message: string, i?: number): void {
        this.errors.push(i === undefined ? { message } : { i, message });
    }

    result(): EditResult {
        if (this.errors.length) return { ok: false, errors: this.errors };
        return { ok: true, applied: this.applied, warnings: this.warnings, notChanged: this.notChanged };
    }

    /** Apply every splice and action to the package; the spans changed per part (offsets into the original text). */
    finish(pkg: OoxmlPackage): Record<string, Span[]> {
        for (const entry of this.replacements.values()) this.add(entry.part, replacementSplices(entry.source, entry.pt, entry.items));
        const spans: Record<string, Span[]> = {};
        for (const [part, list] of this.splices) {
            pkg.spliceText(part, list);
            spans[part] = list.map((s) => ({ start: s.start, end: s.end }));
        }
        for (const action of this.actions) action(pkg);
        return spans;
    }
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
