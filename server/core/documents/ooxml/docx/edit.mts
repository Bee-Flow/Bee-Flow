/**
 * The 'docx.edit' worker job: typed operations on a Word document, all checked
 * before anything changes, written as splices so that every part and every byte
 * the operations do not touch stays as it was.
 *
 *   args { operations: Op[], acknowledge?: Array<'untracked_edit' | 'signature_removed'> }
 *   Op = { op: 'replace_text', find, replace, matchCase?, wholeWord?, scope?: 'body' | 'headers' | 'footers' | 'footnotes' | 'all' }
 *      | { op: 'set_paragraph_text', paragraphId, text }
 *      | { op: 'insert_paragraph_after', paragraphId, text, style? }
 *      | { op: 'delete_paragraph', paragraphId }
 *      | { op: 'insert_table', paragraphId, rows: string[][] }
 *      | { op: 'set_table_cell', table, row, column, text }
 *      | { op: 'add_table_row', table, cells: string[] }
 *      | formatting and pictures (./formatOps.mts; signatures in ./opArgs.mts): set_style, apply_style,
 *        clear_direct_formatting, format_paragraph, format_runs, set_theme, set_table_style,
 *        format_table, set_page_setup, insert_picture, replace_picture
 *
 * Every operation reads the document as it was before this edit (paragraph ids
 * from one inspect stay valid for the whole list). Changes to one element by
 * several operations are merged and written once, in schema order. With track
 * changes on, the edit is refused unless acknowledge holds 'untracked_edit'; a
 * signed file needs 'signature_removed' (./signature.mts). The result is
 * described in ./editPlan.mts; a formatting edit adds `after` and `changed`
 * (./editReview.mts).
 */
import { officeEditLimits, officeFormatLimits } from '../limits.mts';
import type { OoxmlPackage } from '../package.mts';
import { MediaPlanner, mediaIndex } from '../pptx/media.mts';
import { tableRowsOf } from '../tableRows.mts';
import type { Span } from '../xmlSpans.mts';
import { acknowledgements, countField, EditPlan, operationsOf, textField, type EditResult } from './editPlan.mts';
import { reviewWordEdit, type WordReview } from './editReview.mts';
import { newWordChanges, type WordEditContext, type WordOpResult } from './formatContext.mts';
import { FORMAT_OPS, unknownOperation } from './formatOps.mts';
import { findParagraph, openDocx, type DocxParagraph, type StoryKind } from './model.mts';
import { deleteParagraph, insertParagraphAfter, resolveStyle, rewriteParagraph } from './paragraphOps.mts';
import { replaceAcross, replaceArgs, replaceSummary } from './replaceText.mts';
import { headingLevel } from './styles.mts';
import { dropSignature, SIGNATURE_REMOVED, signatureState } from './signature.mts';
import { readStyleSheet } from './styleSheet.mts';
import { addTableRow, insertTable, setTableCell } from './tableOps.mts';
import { wChild } from './wordXml.mts';

export const TRACKED_REFUSAL = 'Track changes is on in this document, and this edit would not show up as tracked changes. Ask the person whether that is fine; if so, repeat the edit with acknowledge ["untracked_edit"].';
const TOC_WARNING = 'This document has a table of contents. It shows the old headings until it is updated in Word (References, Update Table).';

const SCOPES: Readonly<Record<string, readonly StoryKind[]>> = {
    body: ['body'], headers: ['header'], footers: ['footer'], footnotes: ['footnotes', 'endnotes'],
    all: ['body', 'header', 'footer', 'footnotes', 'endnotes'],
};

type Context = WordEditContext;
type Handler = (ctx: Context, op: Record<string, unknown>, i: number) => WordOpResult;

function isHeading(ctx: Context, p: DocxParagraph): boolean {
    return headingLevel(ctx.model.styles, p.styleId, wChild(p.el, 'pPr')) !== null;
}

function paragraphOf(ctx: Context, op: Record<string, unknown>): DocxParagraph | { error: string } {
    const found = findParagraph(ctx.model, op.paragraphId);
    return typeof found === 'string' ? { error: found } : found;
}

function commit(ctx: Context, p: DocxParagraph, i: number, splices: ReturnType<typeof rewriteParagraph>): { error: string } | null {
    if (typeof splices === 'string') return { error: splices };
    const conflict = ctx.plan.claim(p.el, i, `paragraph ${p.id}`);
    if (conflict) return { error: conflict };
    ctx.plan.add(p.story.part, splices);
    if (isHeading(ctx, p)) ctx.headings = true;
    return null;
}

const replaceText: Handler = (ctx, op, i) => {
    const args = replaceArgs(op, i);
    if ('error' in args) return args;
    const kinds = SCOPES[typeof op.scope === 'string' ? op.scope : 'all'];
    if (!kinds) return { error: `Operation ${i} (replace_text) has scope "${String(op.scope)}"; use body, headers, footers, footnotes or all.` };
    const paragraphs = ctx.model.stories.filter((s) => kinds.includes(s.kind)).flatMap((s) => s.paragraphs.map((p) => ({
        part: s.part, source: s.doc.source, pt: p.pt, where: `paragraph ${p.id}`, p,
    })));
    const outcome = replaceAcross(ctx.plan, i, paragraphs, args);
    if (!outcome.found) ctx.plan.notChanged.push({ i, where: 'searched text', text: args.find, reason: replaceSummary(args, outcome) });
    if (outcome.paragraphs.some((x) => isHeading(ctx, (x as typeof paragraphs[number]).p))) ctx.headings = true;
    return replaceSummary(args, outcome);
};

const setParagraphText: Handler = (ctx, op, i) => {
    const p = paragraphOf(ctx, op);
    if ('error' in p) return p;
    const text = textField(op, 'text', i, { allowEmpty: true });
    if (typeof text !== 'string') return text;
    return commit(ctx, p, i, rewriteParagraph(p, text)) ?? `Set the text of paragraph ${p.id}.`;
};

const insertAfter: Handler = (ctx, op, i) => {
    const p = paragraphOf(ctx, op);
    if ('error' in p) return p;
    const text = textField(op, 'text', i, { allowEmpty: true });
    if (typeof text !== 'string') return text;
    const style = op.style === undefined || op.style === null || op.style === '' ? undefined : resolveStyle(ctx.model, String(op.style));
    if (typeof style === 'object') return style;
    const splices = insertParagraphAfter(ctx.model, p, text, style);
    if (typeof splices === 'string') return { error: splices };
    ctx.plan.add(p.story.part, splices);
    if (style && headingLevel(ctx.model.styles, style, undefined) !== null) ctx.headings = true;
    return `Inserted a paragraph after ${p.id}${style ? ` in style ${style}` : ''}.`;
};

const deleteOne: Handler = (ctx, op, i) => {
    const p = paragraphOf(ctx, op);
    if ('error' in p) return p;
    return commit(ctx, p, i, deleteParagraph(p)) ?? `Deleted paragraph ${p.id}.`;
};

const setCell: Handler = (ctx, op, i) => {
    const fields = ['table', 'row', 'column'].map((key) => countField(op, key, i));
    const bad = fields.find((f) => typeof f !== 'number');
    if (bad) return bad as { error: string };
    const [table, row, column] = fields as number[];
    const text = textField(op, 'text', i, { allowEmpty: true });
    if (typeof text !== 'string') return text;
    const edit = setTableCell(ctx.model, table as number, row as number, column as number, text);
    if (typeof edit === 'string') return { error: edit };
    for (const p of edit.paragraphs) {
        const conflict = ctx.plan.claim(p.el, i, `table ${table}, row ${row}, column ${column}`);
        if (conflict) return { error: conflict };
    }
    ctx.plan.add(ctx.model.body.part, edit.splices);
    return `Set the text of table ${table}, row ${row}, column ${column}.`;
};

const addRow: Handler = (ctx, op, i) => {
    const table = countField(op, 'table', i);
    if (typeof table !== 'number') return table;
    const cells = op.cells;
    if (!Array.isArray(cells) || !cells.every((c) => typeof c === 'string')) return { error: `Operation ${i} (add_table_row) needs "cells" as a list of texts.` };
    const splices = addTableRow(ctx.model, table, cells as string[]);
    if (typeof splices === 'string') return { error: splices };
    ctx.plan.add(ctx.model.body.part, splices);
    return `Added a row to table ${table}.`;
};

const insertOneTable: Handler = (ctx, op) => {
    const paragraph = paragraphOf(ctx, op);
    if ('error' in paragraph) return paragraph;
    const rows = tableRowsOf(op.rows);
    if (!rows) return { error: 'Give "rows" as 1–100 rows of text cells with the same number of columns (1–32).' };
    const splices = insertTable(paragraph, rows);
    if (typeof splices === 'string') return { error: splices };
    ctx.plan.add(paragraph.story.part, splices);
    return `Inserted a table with ${rows.length} rows after paragraph ${paragraph.id}.`;
};

const TEXT_OPS: ReadonlyMap<string, Handler> = new Map([
    ['replace_text', replaceText], ['set_paragraph_text', setParagraphText], ['insert_paragraph_after', insertAfter],
    ['delete_paragraph', deleteOne], ['set_table_cell', setCell], ['add_table_row', addRow],
    ['insert_table', insertOneTable],
]);

function runOperation(ctx: Context, op: Record<string, unknown>, i: number): void {
    const name = String(op.op);
    ctx.plan.opNames.set(i, name);
    const handler = TEXT_OPS.get(name) ?? FORMAT_OPS.get(name);
    if (!handler) {
        ctx.plan.fail(unknownOperation(name, i, [...TEXT_OPS.keys()]), i);
        return;
    }
    const outcome = handler(ctx, op, i);
    if (typeof outcome === 'string') ctx.plan.applied.push({ i, op: name, summary: outcome });
    else if ('error' in outcome) ctx.plan.fail(outcome.error, i);
    else ctx.plan.applied.push({ i, op: name, summary: outcome.summary, ...(outcome.refs?.length ? { refs: outcome.refs.slice(0, 12) } : {}) });
}

export type DocxEditResult = EditResult & Partial<WordReview>;

export interface DocxEditOutcome {
    result: DocxEditResult;
    changed: boolean;
    /** Changed spans per part, as offsets into the part's original text (for tests and logs). */
    spans: Record<string, Span[]>;
}

export interface DocxEditOptions {
    /** sha256 -> part of the pictures the package holds (mediaIndex), so a picture is not stored twice. */
    media?: ReadonlyMap<string, string>;
}

function contextOf(pkg: OoxmlPackage, plan: EditPlan, options: DocxEditOptions): Context {
    const model = openDocx(pkg);
    return {
        model, plan, headings: false, sheet: readStyleSheet(model), media: new MediaPlanner(pkg, plan, options.media, 'word/media/image'),
        limits: officeFormatLimits(), changes: newWordChanges(), docs: new Map(), nextPictureId: undefined, addedStyles: new Set(),
    };
}

/** The result with what a formatting edit did (./editReview.mts). */
function withReview(pkg: OoxmlPackage, ctx: Context, result: DocxEditResult, formatting: boolean): DocxEditResult {
    return formatting && result.ok ? { ...result, ...reviewWordEdit(pkg, ctx.changes) } : result;
}

/** Refusals of the whole edit before any operation runs (layout, track changes, signature). */
function checkWhole(ctx: Context, args: unknown, signatureRefusal: string | null): void {
    const { model, plan } = ctx;
    if (!model.body.doc.root.prefix) plan.fail('This Word file is written in an XML layout that cannot be changed here.');
    else if (model.trackRevisions && !acknowledgements(args).includes('untracked_edit')) plan.fail(TRACKED_REFUSAL);
    if (signatureRefusal) plan.fail(signatureRefusal);
}

/** Warnings of an edit that passed: track changes on, headings under a table of contents. */
function warnAfter(ctx: Context): void {
    if (ctx.model.trackRevisions) ctx.plan.warn('Track changes is on in this document; this edit is not marked as tracked changes.');
    if (ctx.headings && ctx.model.stories.some((s) => s.fieldTypes.includes('TOC'))) ctx.plan.warn(TOC_WARNING);
}

const refusedEdit = (plan: EditPlan): DocxEditOutcome => ({ result: plan.result(), changed: false, spans: {} });

/** Plan and apply the edit (synchronous; editDocx also knows the package's pictures). */
export function applyDocxEdit(pkg: OoxmlPackage, args: unknown, options: DocxEditOptions = {}): DocxEditOutcome {
    const plan = new EditPlan();
    const { ops, errors } = operationsOf(args, officeEditLimits().maxOps);
    if (errors.length) return { result: { ok: false, errors }, changed: false, spans: {} };
    const ctx = contextOf(pkg, plan, options);
    const signature = signatureState(pkg, acknowledgements(args));
    checkWhole(ctx, args, signature.refusal);
    if (plan.errors.length) return refusedEdit(plan);
    ops.forEach((op, n) => runOperation(ctx, op, n + 1));
    if (plan.errors.length || !plan.prepare()) return refusedEdit(plan);
    warnAfter(ctx);
    const spans = plan.finish(pkg);
    const changed = Object.keys(spans).length > 0 || plan.actions.length > 0;
    if (changed && signature.signed) {
        dropSignature(pkg);
        plan.warn(SIGNATURE_REMOVED);
    }
    const formatting = changed && ops.some((op) => FORMAT_OPS.has(String(op.op)));
    return { result: withReview(pkg, ctx, plan.result(), formatting), changed, spans };
}

const hasImage = (args: unknown): boolean => {
    const ops = args && typeof args === 'object' ? (args as { operations?: unknown }).operations : undefined;
    return Array.isArray(ops) && ops.some((op) => op && typeof op === 'object' && (op as { image?: unknown }).image !== undefined);
};

/** applyDocxEdit after reading which pictures the package already holds, when the edit adds one. */
export async function editDocx(pkg: OoxmlPackage, args: unknown): Promise<DocxEditOutcome> {
    return applyDocxEdit(pkg, args, hasImage(args) ? { media: await mediaIndex(pkg) } : {});
}

export async function run(pkg: OoxmlPackage, args: unknown): Promise<{ result: DocxEditResult; changed: boolean }> {
    const { result, changed } = await editDocx(pkg, args);
    return { result, changed };
}
