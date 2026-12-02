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
 *      | { op: 'set_table_cell', table, row, column, text }
 *      | { op: 'add_table_row', table, cells: string[] }
 *
 * Every operation reads the document as it was before this edit (paragraph ids
 * from one inspect stay valid for the whole list). With track changes on, the
 * edit is refused unless acknowledge holds 'untracked_edit'; a signed file
 * needs 'signature_removed' (./signature.mts). The result is described in
 * ./editPlan.mts.
 */
import { officeEditLimits } from '../limits.mts';
import type { OoxmlPackage } from '../package.mts';
import type { Span } from '../xmlSpans.mts';
import { acknowledgements, countField, EditPlan, operationsOf, textField, type EditResult } from './editPlan.mts';
import { findParagraph, openDocx, type DocxModel, type DocxParagraph, type StoryKind } from './model.mts';
import { deleteParagraph, insertParagraphAfter, resolveStyle, rewriteParagraph } from './paragraphOps.mts';
import { replaceAcross, replaceArgs, replaceSummary } from './replaceText.mts';
import { headingLevel } from './styles.mts';
import { dropSignature, SIGNATURE_REMOVED, signatureState } from './signature.mts';
import { addTableRow, setTableCell } from './tableOps.mts';
import { wChild } from './wordXml.mts';

export const TRACKED_REFUSAL = 'Track changes is on in this document, and this edit would not show up as tracked changes. Ask the person whether that is fine; if so, repeat the edit with acknowledge ["untracked_edit"].';
const TOC_WARNING = 'This document has a table of contents. It shows the old headings until it is updated in Word (References, Update Table).';

const SCOPES: Readonly<Record<string, readonly StoryKind[]>> = {
    body: ['body'], headers: ['header'], footers: ['footer'], footnotes: ['footnotes', 'endnotes'],
    all: ['body', 'header', 'footer', 'footnotes', 'endnotes'],
};

interface Context {
    model: DocxModel;
    plan: EditPlan;
    headings: boolean;
}

type Handler = (ctx: Context, op: Record<string, unknown>, i: number) => string | { error: string };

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

const HANDLERS: ReadonlyMap<string, Handler> = new Map([
    ['replace_text', replaceText], ['set_paragraph_text', setParagraphText], ['insert_paragraph_after', insertAfter],
    ['delete_paragraph', deleteOne], ['set_table_cell', setCell], ['add_table_row', addRow],
]);

function runOperation(ctx: Context, op: Record<string, unknown>, i: number): void {
    const handler = HANDLERS.get(String(op.op));
    if (!handler) {
        ctx.plan.fail(`Operation ${i}: "${String(op.op)}" is not an operation for Word documents. Use replace_text, set_paragraph_text, insert_paragraph_after, delete_paragraph, set_table_cell or add_table_row.`, i);
        return;
    }
    const outcome = handler(ctx, op, i);
    if (typeof outcome === 'string') ctx.plan.applied.push({ i, op: String(op.op), summary: outcome });
    else ctx.plan.fail(outcome.error, i);
}

export interface DocxEditOutcome {
    result: EditResult;
    changed: boolean;
    /** Changed spans per part, as offsets into the part's original text (for tests and logs). */
    spans: Record<string, Span[]>;
}

export function applyDocxEdit(pkg: OoxmlPackage, args: unknown): DocxEditOutcome {
    const plan = new EditPlan();
    const { ops, errors } = operationsOf(args, officeEditLimits().maxOps);
    if (errors.length) return { result: { ok: false, errors }, changed: false, spans: {} };
    const model = openDocx(pkg);
    const signature = signatureState(pkg, acknowledgements(args));
    if (!model.body.doc.root.prefix) plan.fail('This Word file is written in an XML layout that cannot be changed here.');
    else if (model.trackRevisions && !acknowledgements(args).includes('untracked_edit')) plan.fail(TRACKED_REFUSAL);
    if (signature.refusal) plan.fail(signature.refusal);
    if (plan.errors.length) return { result: plan.result(), changed: false, spans: {} };
    const ctx: Context = { model, plan, headings: false };
    ops.forEach((op, n) => runOperation(ctx, op, n + 1));
    if (plan.errors.length) return { result: plan.result(), changed: false, spans: {} };
    if (model.trackRevisions) plan.warn('Track changes is on in this document; this edit is not marked as tracked changes.');
    if (ctx.headings && model.stories.some((s) => s.fieldTypes.includes('TOC'))) plan.warn(TOC_WARNING);
    const spans = plan.finish(pkg);
    const changed = Object.keys(spans).length > 0 || plan.actions.length > 0;
    if (changed && signature.signed) {
        dropSignature(pkg);
        plan.warn(SIGNATURE_REMOVED);
    }
    return { result: plan.result(), changed, spans };
}

export function run(pkg: OoxmlPackage, args: unknown): { result: EditResult; changed: boolean } {
    const { result, changed } = applyDocxEdit(pkg, args);
    return { result, changed };
}
