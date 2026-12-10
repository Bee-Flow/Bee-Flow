/**
 * The chat's bulk tools for a SPREADSHEET document: what the editor's own sheet
 * assistant could do, offered to the regular chat. Everything runs here, on the
 * server, over the whole tab, so a sheet of 2,000 rows never has to pass
 * through the model cell by cell:
 *
 *   sheet_find           a count and the first cells that match (no data)
 *   sheet_replace        a dry run (count and a sample) unless `confirm: true`, then the write
 *   sheet_query          rows a page at a time, optionally filtered, with the header
 *   sheet_evaluate       formulas computed over the tab without writing them
 *   sheet_fill_formula   one formula filled down a range, references shifting per cell
 *   sheet_create_pivot   a SUM / COUNT / AVERAGE summary table
 *
 * The operations are core/documents/sheetAssist (sheetOps.mts, sheetRefs.js,
 * sheetPivot.js); reading a tab, its workbook and writing cells go through
 * ./sheetDocumentTools.js, as document_read and document_write do. A write
 * answers `_sheetEdit` (every changed cell before and after): the chat hands it
 * to the open sheet as one undo step and the model never reads it.
 *
 * Access: documentBuilderTools.js checks the chat's document scope first; here
 * the caller's own access is getDocument's answer, and a viewer only reads.
 * Personal data the Privacy Shield tokenised in the arguments was restored
 * before the call (usecases/ai/directChat/toolExecSteps.js restoreDlpTokens),
 * so `[person_1]` matches the real value in the cells.
 */
import { createRequire } from 'node:module';
import {
    evaluateFormulas, findCells, newErrors, queryRows, replacePlan, MAX_EVALUATE, QUERY_PAGE, QUERY_PAGE_MAX,
    type Cells, type Shown,
} from '../core/documents/sheetAssist/sheetOps.mts';

const nodeRequire = createRequire(import.meta.url);

interface Tab { id: string; name: string; datatableId: string }
interface SheetDoc { id: string; userId: string; name: string; docType?: string; settings?: unknown; projectRole?: string | null; sharingRole?: string }
type Picked = { tabs: Tab[]; tab: Tab };
type SheetEdit = { tab: string; changes: Record<string, { before: string; after: string }> };
type Evaluate = (cells: Cells, options?: Record<string, unknown>) => Shown;
interface SheetCells {
    readSheet(owner: string, table: string): Promise<{ cells: Cells; rows: number }>;
    writeCells(owner: string, table: string, cells: Cells): Promise<{ cells: Cells }>;
}
interface SheetDocumentTools {
    pickTab(doc: SheetDoc, wanted: unknown): Picked | { error: string };
    workbookFor(doc: SheetDoc, picked: Picked, cells: Cells, sheetCells: SheetCells): Promise<Record<string, unknown>>;
    writeTabCells(doc: SheetDoc, tab: Tab, writes: Cells, sheetCells: SheetCells, current?: Cells | null): Promise<{ saved: number; sheetEdit: SheetEdit }>;
    sheetReadOnly(doc: SheetDoc): boolean;
    importCutNote(doc: SheetDoc, tab: Tab): string;
    READ_ONLY_TEXT: string;
}
type ToolArgs = Record<string, unknown>;
type Result = Record<string, unknown>;

export interface SheetChatDeps {
    documents?: { getDocument(id: string, userId: string): Promise<SheetDoc | null> };
    cells?: SheetCells;
    evaluate?: Evaluate;
}

/** Cell names a find answers at most; the count is always whole. */
const MAX_FIND_NAMES = 50;
/** Cells a replace dry run shows as a sample. */
const SAMPLE = 10;

const docProp = { documentId: { type: 'string', description: 'The spreadsheet document.' } };
const tabProp = { tab: { type: 'string', description: 'The tab, by id or name (any case). Default: the first tab.' } };
const whereProps = {
    column: { type: 'string', description: 'Only this column: its letter (A–Z) or its header in row 1; then rows 2 and down.' },
    range: { type: 'string', description: 'Only this range, e.g. "A2:C500".' },
    caseSensitive: { type: 'boolean', description: 'Default false.' },
};
const fn = (name: string, description: string, properties: Record<string, object>, required: string[]) => ({
    type: 'function' as const,
    function: { name, description, parameters: { type: 'object', properties: { ...docProp, ...tabProp, ...properties }, required: ['documentId', ...required] } },
});

export const SHEET_CHAT_TOOLS = [
    fn('sheet_find', 'SPREADSHEETS: count and locate cells on the server; no rows come back. match: "contains" (default), "equals" (the whole cell), "regex", or "condition" (">=100", "<>Paid"). Answers the count and the first 50 cell names. Use it for "how many" and before a bulk change.', {
        match: { type: 'string', enum: ['contains', 'equals', 'regex', 'condition'] },
        value: { type: 'string', description: 'What to look for.' },
        ...whereProps,
    }, ['value']),
    fn('sheet_replace', 'SPREADSHEETS: change many cells at once on the server ("every Sem in Voornaam becomes Harmen"), however large the tab. match: "whole" (the whole cell, default), "substring", or "regex" ($1 for a group). Without confirm it changes NOTHING: it answers how many cells match and a sample. Then call it again with the same arguments and confirm: true to write. Formulas are left alone. The user can undo it in the open sheet.', {
        match: { type: 'string', enum: ['whole', 'substring', 'regex'] },
        find: { type: 'string' },
        replace: { type: 'string', description: 'The new text ("" empties the matched part or cell).' },
        confirm: { type: 'boolean', description: 'true writes; leave it out for the dry run.' },
        ...whereProps,
    }, ['find', 'replace']),
    fn('sheet_query', `SPREADSHEETS: read rows a page at a time instead of a whole tab. columns: letters or headers (default: every used column); where: { column, match, value } keeps the rows whose cell matches (match as sheet_find); offset and limit (default ${QUERY_PAGE}, at most ${QUERY_PAGE_MAX}). Answers the header (row 1), rows [{ row, cells }], total and nextOffset.`, {
        columns: { type: 'array', items: { type: 'string' } },
        where: { type: 'object', properties: { column: { type: 'string' }, match: { type: 'string', enum: ['contains', 'equals', 'regex', 'condition'] }, value: { type: 'string' }, caseSensitive: { type: 'boolean' } } },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
    }, []),
    fn('sheet_evaluate', `SPREADSHEETS: compute up to ${MAX_EVALUATE} formulas against a tab WITHOUT writing them, e.g. ["=COUNTIF(A2:A2000,\\"Sem\\")", "=SUM(C2:C2000)"]. Use it for every count, total or average you report: never count or add up cells yourself.`, {
        formulas: { type: 'array', items: { type: 'string' } },
    }, ['formulas']),
    fn('sheet_fill_formula', 'SPREADSHEETS: write ONE formula over a whole range, as it reads in the range\'s top-left cell; relative references shift per cell like fill-down ($ anchors stay). E.g. range "D2:D500", formula "=B2*C2". Answers what the first cells show and any new errors. The user can undo it in the open sheet.', {
        range: { type: 'string' },
        formula: { type: 'string' },
    }, ['range', 'formula']),
    fn('sheet_create_pivot', 'SPREADSHEETS: write a small summary table: per distinct value of rowField, the SUM, COUNT or AVERAGE of valuesField (both header names in the first row of sourceRange), at targetCell on the same tab. For a live summary prefer formulas (COUNTIF, SUMIF) with document_write.', {
        sourceRange: { type: 'string', description: 'The data with its header row, e.g. "A1:C200".' },
        rowField: { type: 'string' },
        valuesField: { type: 'string' },
        aggregation: { type: 'string', enum: ['SUM', 'COUNT', 'AVERAGE'] },
        targetCell: { type: 'string', description: 'Top-left cell of the new table, e.g. "F1".' },
    }, ['sourceRange', 'rowField', 'valuesField', 'aggregation', 'targetCell']),
];

export const SHEET_CHAT_TOOL_NAMES: ReadonlySet<string> = new Set(SHEET_CHAT_TOOLS.map((t) => t.function.name));
/** The tools that change cells (a replace only with confirm). */
const WRITING = new Set(['sheet_replace', 'sheet_fill_formula', 'sheet_create_pivot']);

/** One tab as a tool works on it: its cells and what they show. */
interface Loaded { doc: SheetDoc; picked: Picked; cells: Cells; shown: Shown }
/** The modules a tool works through (the real ones, or a test's). */
interface Io {
    sheetTools: SheetDocumentTools;
    documents: NonNullable<SheetChatDeps['documents']>;
    cells: SheetCells;
    evaluate: Evaluate;
}
type Handler = (io: Io, t: Loaded, args: ToolArgs) => Promise<Result> | Result;

async function load(io: Io, args: ToolArgs, userId: string): Promise<Loaded | { error: string }> {
    const doc = await io.documents.getDocument(String(args.documentId || ''), userId);
    if (!doc) return { error: 'Document not found.' };
    if (doc.docType !== 'spreadsheet') return { error: 'This document is not a spreadsheet: the sheet_ tools work on spreadsheets only. Use document_read and document_edit.' };
    const picked = io.sheetTools.pickTab(doc, args.tab);
    if ('error' in picked) return picked;
    const { cells } = await io.cells.readSheet(doc.userId, picked.tab.datatableId);
    const options = await io.sheetTools.workbookFor(doc, picked, cells, io.cells);
    return { doc, picked, cells, shown: io.evaluate(cells, options) };
}

/**
 * The evaluation options for the tab as `cells` has it: the other tabs ITS formulas name, read again, and the tab
 * itself as it now stands. The options load() used fit the stored cells only; a new formula may name a tab none of
 * them did (that tab would be missing: #REF!), and the engine reads the active tab from the workbook, not from `cells`.
 */
const optionsFor = (io: Io, t: Loaded, cells: Cells) => io.sheetTools.workbookFor(t.doc, t.picked, cells, io.cells);

const tabOf = (t: Loaded) => ({ id: t.picked.tab.id, name: t.picked.tab.name });

/** Write, and say what the written cells now show and which newly show an error. */
async function write(io: Io, t: Loaded, writes: Cells, what: string): Promise<Result> {
    const { saved, sheetEdit } = await io.sheetTools.writeTabCells(t.doc, t.picked.tab, writes, io.cells, t.cells);
    const after: Cells = { ...t.cells };
    for (const [k, v] of Object.entries(writes)) { if (v === '') delete after[k]; else after[k] = v; }
    const shownAfter = io.evaluate(after, await optionsFor(io, t, after));
    const names = Object.keys(writes);
    const sample = names.slice(0, 10).map((n) => `${n}=${String(shownAfter[n]?.display ?? '')}`).join(', ');
    const errors = newErrors(t.shown, shownAfter);
    return {
        documentId: t.doc.id, name: t.doc.name, tab: tabOf(t), written: saved, newErrors: errors,
        ...(Object.keys(sheetEdit.changes).length ? { _sheetEdit: sheetEdit } : {}),
        message: `${what} Wrote ${saved} cell(s) in tab "${t.picked.tab.name}". Now showing: ${sample}${names.length > 10 ? ` (… ${names.length - 10} more)` : ''}.`
            + (errors.length ? ` NEW ERRORS: ${errors.join(', ')}. Fix them.` : ' No new errors.')
            + ' The user can undo this in the open sheet.',
    };
}

async function replaceCells(io: Io, t: Loaded, args: ToolArgs): Promise<Result> {
    const plan = replacePlan(t.cells, t.shown, args);
    if ('error' in plan) return plan;
    const names = Object.keys(plan.writes);
    const skipped = plan.skippedFormulas ? ` ${plan.skippedFormulas} formula cell(s) also match and are left alone.` : '';
    if (!names.length) return { documentId: t.doc.id, tab: tabOf(t), dryRun: args.confirm !== true, matched: 0, replaced: 0, message: `No cell matches, nothing to replace.${skipped}` };
    if (args.confirm !== true) {
        return {
            documentId: t.doc.id, tab: tabOf(t), dryRun: true, matched: names.length, skippedFormulas: plan.skippedFormulas,
            sample: names.slice(0, SAMPLE).map((cell) => ({ cell, before: t.cells[cell], after: plan.writes[cell] })),
            message: `Dry run, nothing changed: ${names.length} cell(s) would change.${skipped} When this is what the user asked, call sheet_replace again with the same arguments and confirm: true.`,
        };
    }
    const done = await write(io, t, plan.writes, `Replaced ${names.length} cell(s).${skipped}`);
    return { ...done, replaced: names.length };
}

const HANDLERS: Record<string, Handler> = {
    sheet_find(io, t, args) {
        const found = findCells(t.cells, t.shown, args);
        if ('error' in found) return found;
        const count = found.cells.length;
        return {
            documentId: t.doc.id, tab: tabOf(t), count, cells: found.cells.slice(0, MAX_FIND_NAMES), truncated: count > MAX_FIND_NAMES,
            message: `${count} cell(s) match${count > MAX_FIND_NAMES ? `; the first ${MAX_FIND_NAMES} are named` : ''}. ${io.sheetTools.importCutNote(t.doc, t.picked.tab)}`.trim(),
        };
    },
    sheet_replace: replaceCells,
    sheet_query(io, t, args) {
        const page = queryRows(t.cells, t.shown, args);
        if ('error' in page) return page;
        return {
            documentId: t.doc.id, tab: tabOf(t), ...page,
            message: `Rows ${page.rows.length ? `${page.rows[0].row}–${page.rows[page.rows.length - 1].row}` : 'none'} of ${page.total} (cells show what formulas compute; \`formulas\` names them).`
                + `${page.nextOffset === null ? '' : ` Next page: offset ${page.nextOffset}.`} ${io.sheetTools.importCutNote(t.doc, t.picked.tab)}`.trimEnd(),
        };
    },
    async sheet_evaluate(io, t, args) {
        const list = Array.isArray(args.formulas) ? args.formulas : [];
        if (!list.length) return { error: 'Give formulas, e.g. ["=COUNTA(A2:A2000)"].' };
        // The tabs these formulas name are read too, not only the ones the stored cells name.
        const probe: Cells = { ...t.cells };
        list.forEach((f, i) => { probe[`ZZ${i + 1}`] = String(f).startsWith('=') ? String(f) : `=${String(f)}`; });
        return { documentId: t.doc.id, tab: tabOf(t), results: evaluateFormulas(t.cells, list, io.evaluate, await optionsFor(io, t, probe)) };
    },
    sheet_fill_formula(io, t, args) {
        const { fillRange } = nodeRequire('../core/documents/sheetAssist/sheetRefs') as { fillRange(range: unknown, formula: string): Cells | null };
        const formula = String(args.formula || '').trim();
        if (!formula) return { error: 'Give the formula as it reads in the range\'s first cell, e.g. "=B2*C2".' };
        const filled = fillRange(args.range, formula.startsWith('=') ? formula : `=${formula}`);
        return filled ? write(io, t, filled, `Filled ${String(args.range)}.`) : { error: 'Give a range like "D2:D200" inside A1:Z2000.' };
    },
    sheet_create_pivot(io, t, args) {
        const { pivotWrites } = nodeRequire('../core/documents/sheetAssist/sheetPivot') as { pivotWrites(sheet: { staged: Cells; shown: Shown }, args: ToolArgs): { error: string } | { writes: Cells } };
        const pivot = pivotWrites({ staged: t.cells, shown: t.shown }, args);
        return 'error' in pivot ? { error: pivot.error } : write(io, t, pivot.writes, `Made the summary at ${String(args.targetCell)}.`);
    },
};

export function makeSheetChatTools(deps: SheetChatDeps = {}) {
    const io = (): Io => ({
        sheetTools: nodeRequire('./sheetDocumentTools') as SheetDocumentTools,
        documents: deps.documents || (nodeRequire('../stores/documentStore') as Io['documents']),
        cells: deps.cells || (nodeRequire('../core/documents/sheetCells') as SheetCells),
        evaluate: deps.evaluate || (nodeRequire('../shared/expr/sheet.mjs') as { evaluateSheet: Evaluate }).evaluateSheet,
    });

    async function execute(name: string, args: ToolArgs, userId: string): Promise<Result> {
        const handler = Object.hasOwn(HANDLERS, name) ? HANDLERS[name] : null;
        if (!handler) return { error: `Unknown spreadsheet tool: ${name}` };
        const tools = io();
        const t = await load(tools, args, userId);
        if ('error' in t) return t;
        const writes = WRITING.has(name) && (name !== 'sheet_replace' || args.confirm === true);
        if (writes && tools.sheetTools.sheetReadOnly(t.doc)) return { error: tools.sheetTools.READ_ONLY_TEXT };
        try {
            return await handler(tools, t, args);
        } catch (e) {
            // A refusal the model can act on (a cell the store will not take) comes back as text.
            const status = Number((e as { status?: unknown } | null)?.status);
            if (status >= 400 && status < 500) return { error: (e as Error).message };
            throw e;
        }
    }

    return { execute };
}

const real = makeSheetChatTools();

/** Run one sheet_ tool for the chat (documentBuilderTools.js dispatches here). */
export function executeSheetChatTool(name: string, args: ToolArgs, userId: string): Promise<Result> {
    return real.execute(name, args, userId);
}
