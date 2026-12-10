/**
 * office_edit's work on the bytes: every operation of one call applied in order on one working
 * copy, all or nothing.
 *
 *   set_properties, remove_personal_info   the metadata handler 'meta.edit' (one operation per job);
 *                                          on a PDF setPdfProperties / removePdfPersonalInfo
 *   any other operation                    the format's own edit handler `<family>.edit`; a run of
 *                                          such operations goes to it as one list, untouched
 *   replace_pages, insert_pages, …         on a PDF, a run of page operations goes to ./pdfPages.mts as one list (one
 *                                          load, one save); `deps.pdfSource` reads an operation's `source`, and
 *                                          `pdfPages` says which pages replace_pages took out and put in
 *   replace_text                           on a PDF, a short run of text changed where it stands (./pdfText.mts)
 *   crop, grayscale, rotate, …             on a picture, local edits in its own format (../media/imageEdit.mts)
 *
 * Signed files, one rule for every format: an edit of a signed package is refused unless
 * `acknowledge` holds "signature_removed"; with it the signature parts are dropped first
 * ('package.signature'), so the format handlers see an unsigned package and never apply their
 * own copy of the rule, and the result says once that the copy is no longer signed. A signed PDF
 * is refused by the PDF writer itself.
 *
 * Refusals are result data ({ ok: false, errors: [{ i?, message }] }, i counting operations from
 * 1 over the whole call, and a message that names its operation names it by that same number).
 * Nothing is returned to store when any operation refused.
 */
import { editImage, ImageEditError } from '../media/imageEdit.mts';
import { findMaskedToken } from '../privacy/maskedTokens.mts';
import { applyPdfPageOps, PDF_PAGE_OPERATIONS, PdfPageError, pdfPageLimits, PdfSourceError, type LoadPdfSource, type PageTrack } from './pdfPages.mts';
import { replacePdfText } from './pdfText.mts';
import { SIGNATURE_REMOVED, SIGNED_REFUSAL } from './ooxml/docx/signature.mts';
import { isOfficeFileError } from './ooxml/errors.mts';
import { exceeds } from './ooxml/limits.mts';
import type { OoxmlJobRequest, OoxmlJobResult } from './ooxml/worker.mts';
import { handlerFamily, notRegisteredSentence } from './officeInspect.mts';
import type { ResolvedOfficeFile } from './officeFileRef.mts';

export const META_OPERATIONS: ReadonlySet<string> = new Set(['set_properties', 'remove_personal_info']);

export type Operation = Record<string, unknown> & { op: string };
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
export interface EditError { i?: number; message: string }
/** A finding about the changed file (PowerPoint: a new overlap, off-slide shape, likely overflow, low contrast). */
export interface EditIssue { ref: string; kind: string; detail: string }

export interface EditDone {
    ok: true;
    bytes: Buffer | null;
    format: string;
    applied: Applied[];
    warnings: string[];
    notChanged: Array<{ i?: number }>;
    /** Lines of the changed objects, as the format's layout view writes them. */
    after: string[];
    issues: EditIssue[];
    /** Refs of the changed objects (the client highlights them). */
    changed: string[];
    /** A PDF whose pages were replaced: those pages in the file before the edit, and their replacements in the new version. */
    pdfPages?: { before: number[]; after: number[] };
}

export type EditOutcome = EditDone | { ok: false; errors: EditError[] };

export interface EditDeps {
    runJob(request: OoxmlJobRequest): Promise<OoxmlJobResult>;
    hasHandler(name: string): boolean;
    setPdfProperties(bytes: Buffer, args: unknown): Promise<{ bytes: Buffer; summary: string[]; warnings: string[] }>;
    removePdfPersonalInfo(bytes: Buffer): Promise<{ bytes: Buffer; removed: string[]; left: string[] }>;
    /** The bytes of a PDF page operation's `source` (a designed document rendered, or a PDF of the chat). */
    pdfSource?: LoadPdfSource;
}

/** The operations of a call, checked for shape, count and unresolved privacy placeholders. */
export function checkOperations(raw: unknown, maxOps: number): { ops: Operation[] } | { error: string } {
    if (!Array.isArray(raw) || raw.length === 0) return { error: 'The edit needs "operations": a list of at least one operation, each with an "op".' };
    if (exceeds(raw.length, maxOps)) return { error: `One edit can hold at most ${maxOps} operations; this one has ${raw.length}. Split it into smaller edits.` };
    const ops: Operation[] = [];
    for (const [n, op] of raw.entries()) {
        if (!op || typeof op !== 'object' || Array.isArray(op) || typeof (op as { op?: unknown }).op !== 'string') {
            return { error: `Operation ${n + 1} needs an "op" naming what to do.` };
        }
        const token = findMaskedToken(op);
        if (token) {
            return { error: `Operation ${n + 1} still holds the privacy placeholder ${token}. Its real value is not known in this conversation, so it is not written into the file. Use the real value, or ask the person for it.` };
        }
        ops.push(op as Operation);
    }
    return { ops };
}

interface Group { start: number; meta: boolean; ops: Operation[] }

/** Consecutive operations of the same kind (metadata or the format's own) as one group. */
function groupsOf(ops: Operation[], family: string | null): Group[] {
    const groups: Group[] = [];
    ops.forEach((op, n) => {
        const meta = META_OPERATIONS.has(op.op);
        const last = groups[groups.length - 1];
        const dependsOnReplacement = family === 'docx' && op.op === 'format_runs' && typeof op.find === 'string'
            && op.refs === undefined && op.from === undefined && op.to === undefined
            && last?.ops.some((prev) => prev.op === 'replace_text' && prev.replace === op.find && prev.find !== prev.replace);
        if (last && last.meta === meta && !meta && !dependsOnReplacement) last.ops.push(op);
        else groups.push({ start: n, meta, ops: [op] });
    });
    return groups;
}

class Working {
    /** True once an operation produced new bytes. */
    updated = false;
    readonly applied: Applied[] = [];
    readonly warnings: string[] = [];
    readonly notChanged: Array<{ i?: number }> = [];
    readonly after: string[] = [];
    readonly issues: EditIssue[] = [];
    readonly changed: string[] = [];

    bytes: Buffer;
    /** A PDF's pages so far: where each came from, and the pages of the file that replace_pages took out. */
    pages: PageTrack | undefined;

    constructor(bytes: Buffer) {
        this.bytes = bytes;
    }

    take(output: Buffer | null): void {
        if (!output) return;
        this.bytes = output;
        this.updated = true;
    }

    warn(sentences: readonly string[]): void {
        for (const s of sentences) if (!this.warnings.includes(s)) this.warnings.push(s);
    }
}

const errorMessage = (err: unknown): string | null => (isOfficeFileError(err) || (err instanceof Error && err.name === 'PdfMetaError') ? (err as Error).message : null);

/**
 * What a format's edit handler answers (every format counts operations from 1): refusals in
 * `errors`, `notChanged`, and Excel says whether formulas wait for a recalculation.
 */
interface FormatResult {
    ok: boolean;
    errors?: EditError[];
    applied?: Applied[];
    warnings?: string[];
    notChanged?: Array<{ i?: number }>;
    recalcOnOpen?: boolean;
    after?: string[];
    issues?: EditIssue[];
    changed?: string[];
}

export const RECALC_ON_OPEN = 'Excel recalculates the formulas when the file is opened; until then the changed formulas have no stored result.';

function refusalsOf(r: FormatResult): EditError[] {
    return r.errors?.length ? r.errors : [{ message: 'The edit was refused.' }];
}

/**
 * A format handler names an operation by its place in the list it was given ("Operation 2 (…)",
 * "Operation 2: …"); the call's list may hold metadata operations before it, so the name is moved to
 * the operation's place in the whole call, the number `i` already carries.
 */
export function renumbered(message: string, local: number, global: number): string {
    const head = `Operation ${local}`;
    if (local === global || !message.startsWith(head)) return message;
    const next = message.charAt(head.length);
    return next === ':' || next === ' ' ? `Operation ${global}${message.slice(head.length)}` : message;
}

async function runFormatGroup(group: Group, handler: string, acknowledge: string[], w: Working, deps: EditDeps): Promise<EditError[]> {
    const { result, output } = await deps.runJob({ handler, buffer: w.bytes, args: { operations: group.ops, acknowledge } });
    const r = result as FormatResult;
    const at = (i: number | undefined) => (typeof i === 'number' ? group.start + i : undefined);
    if (!r.ok) return refusalsOf(r).map((e) => (e.i === undefined ? { message: e.message } : { i: at(e.i), message: renumbered(e.message, e.i, at(e.i) as number) }));
    for (const a of r.applied ?? []) w.applied.push({ ...a, i: at(a.i) as number });
    for (const n of r.notChanged ?? []) w.notChanged.push({ ...n, i: at(n.i) });
    w.warn(r.warnings ?? []);
    w.after.push(...(r.after ?? []));
    w.issues.push(...(r.issues ?? []));
    w.changed.push(...(r.changed ?? []));
    if (r.recalcOnOpen) w.warn([RECALC_ON_OPEN]);
    w.take(output);
    return [];
}

async function runMetaOp(op: Operation, i: number, w: Working, deps: EditDeps): Promise<EditError[]> {
    let job: OoxmlJobResult;
    try {
        job = await deps.runJob({ handler: 'meta.edit', buffer: w.bytes, args: op });
    } catch (err) {
        const message = isOfficeFileError(err) && err.code === 'invalid_job' ? err.message : null;
        if (message) return [{ i, message }];
        throw err;
    }
    const r = job.result as { summary?: string[]; removed?: string[]; left?: string[]; nothingToRemove?: boolean };
    const said = r.summary ?? r.removed ?? [];
    w.applied.push({ i, op: op.op, summary: said.length ? said.join(' ') : 'Nothing needed changing.' });
    w.warn(r.left ?? []);
    w.take(job.output);
    return [];
}

async function applyPackage(bytes: Buffer, ops: Operation[], acknowledge: string[], deps: EditDeps): Promise<EditOutcome> {
    const probe = (await deps.runJob({ handler: 'package.signature', buffer: bytes, args: {} })).result as { signed: boolean; format: string };
    if (probe.signed && !acknowledge.includes('signature_removed')) return { ok: false, errors: [{ message: SIGNED_REFUSAL }] };
    const family = handlerFamily(probe.format);
    const groups = groupsOf(ops, family);
    const missing = groups.find((g) => !g.meta && (!family || !deps.hasHandler(`${family}.edit`)));
    if (missing) return { ok: false, errors: [{ i: missing.start + 1, message: family ? notRegisteredSentence(family, 'change') : 'This kind of Office file cannot be changed here.' }] };
    const w = new Working(bytes);
    if (probe.signed) w.bytes = (await deps.runJob({ handler: 'package.signature', buffer: bytes, args: { remove: true } })).output ?? bytes;
    for (const group of groups) {
        const errors = group.meta
            ? await runMetaOp(group.ops[0] as Operation, group.start + 1, w, deps)
            : await runFormatGroup(group, `${family}.edit`, acknowledge, w, deps);
        if (errors.length) return { ok: false, errors };
    }
    if (w.updated && probe.signed) w.warn([SIGNATURE_REMOVED]);
    return done(w, probe.format);
}

async function applyPdfOp(op: Operation, i: number, w: Working, deps: EditDeps): Promise<EditError[]> {
    if (op.op === 'set_properties') {
        const { op: _op, ...props } = op;
        const r = await deps.setPdfProperties(w.bytes, props);
        w.applied.push({ i, op: op.op, summary: r.summary.join(' ') });
        w.warn(r.warnings);
        if (r.bytes !== w.bytes) w.take(r.bytes);
        return [];
    }
    if (op.op === 'remove_personal_info') {
        const r = await deps.removePdfPersonalInfo(w.bytes);
        w.applied.push({ i, op: op.op, summary: r.removed.length ? r.removed.join(' ') : 'Nothing needed removing.' });
        w.warn(r.left);
        if (r.bytes !== w.bytes && r.removed.length) w.take(r.bytes);
        return [];
    }
    if (op.op === 'replace_text') {
        const r = await replacePdfText(w.bytes, op, i);
        w.applied.push({ i, op: op.op, summary: r.summary });
        w.warn(r.warnings);
        w.after.push(...r.after);
        w.take(r.bytes);
        return [];
    }
    return [{ i, message: `Operation ${i}: a PDF's text is changed in place with replace_text, its pages with replace_pages, insert_pages, delete_pages, move_pages or rotate_pages, its properties with set_properties or remove_personal_info; "${op.op}" is none of these. To change more of a page than a short run of text, make that page as a designed document and replace_pages it in.` }];
}

/** No source can be read in this call (the caller gave no reader). */
const noSource: LoadPdfSource = () => Promise.reject(new PdfSourceError('the source of this operation cannot be read here.'));

/** A run of page operations from `start`: one load and one save. */
async function applyPageRun(ops: Operation[], start: number, w: Working, deps: EditDeps): Promise<void> {
    const run = ops.map((op, k) => ({ i: start + k + 1, op }));
    const r = await applyPdfPageOps(w.bytes, run, deps.pdfSource ?? noSource, pdfPageLimits(), w.pages);
    w.applied.push(...r.applied);
    w.warn(r.warnings);
    w.after.splice(0, w.after.length, ...r.after);
    w.pages = r.track;
    w.take(r.bytes);
}

/** The operations as runs: consecutive page operations together, every other operation on its own. */
function pdfRuns(ops: Operation[]): Array<{ start: number; ops: Operation[]; pages: boolean }> {
    const runs: Array<{ start: number; ops: Operation[]; pages: boolean }> = [];
    ops.forEach((op, n) => {
        const pages = PDF_PAGE_OPERATIONS.has(op.op);
        const last = runs[runs.length - 1];
        if (pages && last?.pages) last.ops.push(op);
        else runs.push({ start: n, ops: [op], pages });
    });
    return runs;
}

async function applyPdf(bytes: Buffer, ops: Operation[], deps: EditDeps): Promise<EditOutcome> {
    const w = new Working(bytes);
    for (const run of pdfRuns(ops)) {
        let errors: EditError[];
        try {
            if (run.pages) {
                await applyPageRun(run.ops, run.start, w, deps);
                errors = [];
            } else errors = await applyPdfOp(run.ops[0] as Operation, run.start + 1, w, deps);
        } catch (err) {
            const message = errorMessage(err);
            if (!message) throw err;
            errors = [{ i: err instanceof PdfPageError ? err.i : run.start + 1, message }];
        }
        if (errors.length) return { ok: false, errors };
    }
    const out = done(w, 'pdf');
    const replaced = w.pages?.replacedFrom ?? [];
    if (replaced.length && w.pages) {
        out.pdfPages = { before: [...replaced].sort((a, b) => a - b), after: w.pages.origins.flatMap((o, k) => ('added' in o && o.added === 'replace' ? [k + 1] : [])) };
    }
    return out;
}

function done(w: Working, format: string): EditDone {
    return {
        ok: true, bytes: w.updated ? w.bytes : null, format, applied: w.applied, warnings: w.warnings, notChanged: w.notChanged,
        after: w.after, issues: w.issues, changed: w.changed,
    };
}

/** A picture: every operation on one working copy, the result in the picture's own format. */
async function applyImage(bytes: Buffer, ops: Operation[]): Promise<EditOutcome> {
    try {
        const out = await editImage(bytes, ops);
        const w = new Working(bytes);
        w.applied.push(...out.applied);
        w.after.push(`Picture: ${out.width}x${out.height} px, ${out.format}.`);
        w.take(out.bytes);
        return done(w, out.format);
    } catch (err) {
        if (err instanceof ImageEditError) return { ok: false, errors: [{ message: err.message }] };
        throw err;
    }
}

/** Apply the operations to a file's bytes; the new bytes (null when nothing changed) or the refusals. */
export async function applyEdit(file: ResolvedOfficeFile, bytes: Buffer, ops: Operation[], acknowledge: string[], deps: EditDeps): Promise<EditOutcome> {
    if (file.kind === 'image') return applyImage(bytes, ops);
    if (file.kind === 'pdf') return applyPdf(bytes, ops, deps);
    return applyPackage(bytes, ops, acknowledge, deps);
}
