/**
 * The one line under a node's name on the canvas.
 *
 * The well-made cards (Loop, Condition, Notification, the privacy trio) already
 * say something a person can read. The Lists and Data cards printed raw config
 * instead: "by deep-equal", a bare field name in monospace, "addDays", "7200s",
 * "first 10". Worse, none of them named the LIST they act on — so four Lists
 * nodes hanging off one search read as four identical cards with different
 * titles, and the only way to tell them apart was to open each one.
 *
 * Pure string functions, no React, so they can be tested directly and reused by
 * any surface that needs a one-line description of a step.
 *
 * `stepLabelById` comes from flow/layout.js via every node's `data`, and turns
 * `steps.s1.output.results` into `‹Search email›.results`.
 */

import { humanizeExpression, humanizeFieldKey } from './displayHelpers';
import { approvalDeadline, dateTimeSummary, english, waitSummary } from './timeSummary';
export { approvalDeadline, dateTimeSummary, waitSummary };
import { listPathLabel } from '../mapping/listPathLabel';
import type { NodeStep, TFn } from './nodes/nodeProps';

type StepLabels = Map<string, string> | null | undefined;

/**
 * The source list, named the way the user named the step that made it.
 * `stepLabelById` is the Map from displayHelpers.buildStepLabelMap. The ‹›
 * marks stay: they are the canvas's existing way of saying "this bit is a step
 * you named", and LoopNode already reads that way.
 */
function listName(arrayRef: string, stepLabelById: StepLabels) {
    if (!arrayRef) return null;
    return humanizeExpression(arrayRef, stepLabelById) || arrayRef;
}

type ListOptions = { stepLabelById?: StepLabels; t?: TFn };

/**
 * Each returns either a plain string, or `{ muted: string }` for the
 * "not answered yet" state the card renders in italic. Never a raw config key.
 */

export function limitSummary(step: NodeStep, { stepLabelById, t = english }: ListOptions = {}) {
    if (!step.arrayRef) return { muted: t('automation_canvas.empty_list', 'no list picked yet') };
    const n = Number(step.count);
    const count = Number.isFinite(n) ? n : 0;
    const source = listName(step.arrayRef, stepLabelById);
    if (count === 0) return t('automation_canvas.list_none', 'Nothing from {source}', { source });
    return step.mode === 'last'
        ? t('automation_canvas.list_last', 'Last {count} of {source}', { count, source })
        : t('automation_canvas.list_first', 'First {count} of {source}', { count, source });
}

export function dedupeSummary(step: NodeStep, { stepLabelById, t = english }: ListOptions = {}) {
    if (!step.arrayRef) return { muted: t('automation_canvas.empty_list', 'no list picked yet') };
    // "by deep-equal" was the old line: accurate, and the single most
    // developer-only string on the canvas.
    const source = listName(step.arrayRef, stepLabelById);
    return step.keyField
        ? t('automation_canvas.distinct', 'One per {field} · from {source}', { field: humanizeFieldKey(step.keyField), source })
        : t('automation_canvas.unique', 'Identical items removed from {source}', { source });
}

/** "From Read many ▸ Messages": the outer list a flatten works through, or "Pick a list" (muted). */
/** @param {Partial<NodeStep>} step @param {{ stepLabelById?: Map<string, string> | null, t?: TFn | null }} [opts] */
export function flattenSummary(step: Partial<NodeStep>, { stepLabelById, t = null }: { stepLabelById?: StepLabels; t?: TFn | null } = {}) {
    const route = String(step?.arrayRef || '');
    const wild = route.indexOf('[*]');
    const outer = wild > 0 ? route.slice(0, wild) : route.trim();
    if (!outer) return { muted: t ? t('flatten_node.card.pick', 'Pick a list') : 'Pick a list' };
    const source = listPathLabel(outer, stepLabelById, t, { compact: true }) || outer;
    return t ? t('flatten_node.card.from', 'From {source}', { source }) : `From ${source}`;
}

export function aggregateSummary(step: NodeStep, { stepLabelById, t = english }: ListOptions = {}) {
    if (!step.arrayRef) return { muted: t('automation_canvas.empty_list', 'no list picked yet') };
    if (!step.field) return { muted: t('automation_canvas.collect_hint', 'pick which field to collect') };
    const source = listName(step.arrayRef, stepLabelById);
    return t('automation_canvas.collect', '{field} from every item of {source}', { field: humanizeFieldKey(step.field), source });
}

/**
 * What a datatable node says on the canvas without being opened.
 *
 * The table's NAME, never its id — a user picked "Customers" from a list and
 * must see "Customers" back. `tableNameById` is threaded from the catalog; when
 * it has not loaded yet the summary stays muted rather than showing tbl_1a2b3c,
 * which would read as an error.
 */
function tableAction(op: string | undefined, t: TFn) {
    switch (op) {
        case 'add_row': return t('automation_canvas.add_row', 'Add a row to');
        case 'save_row': return t('automation_canvas.save_row', 'Add or update a row in');
        case 'update_rows': return t('automation_canvas.update_rows', 'Update rows in');
        case 'delete_rows': return t('automation_canvas.delete_rows', 'Delete rows from');
        default: return t('automation_canvas.find_rows', 'Find rows in');
    }
}

export function datatableSummary(step: NodeStep, { tableNameById, t = english }: { tableNameById?: Record<string, string>; t?: TFn } = {}) {
    if (!step.datatableId) return { muted: t('automation_canvas.no_table', 'no table picked yet') };
    const name = tableNameById?.[step.datatableId];
    const verb = tableAction(step.op, t);
    const fields = (Array.isArray(step.where) ? step.where : [])
        .map(w => w?.field).filter(Boolean).map(humanizeFieldKey).join(` ${t('automation_canvas.and', 'and')} `);
    const where = fields ? ` ${t('automation_canvas.where', 'where {fields}', { fields })}` : '';
    // Was reached on EVERY datatable card until the name map was threaded
    // through buildLayout (K10): `tableNameById` was never supplied, so a
    // perfectly good table always read as one you could no longer see. Kept as
    // a fallback because a genuinely deleted table still lands here — but only
    // once the catalog has actually loaded.
    if (!name) {
        const table = tableNameById ? t('automation_canvas.gone_table', 'a table you can no longer see') : t('automation_canvas.table', 'a table');
        return { muted: `${verb.toLowerCase()} ${table}` };
    }
    if (step.op === 'save_row' && !step.matchColumn) return { muted: t('automation_canvas.match_column', 'pick the column that decides add or update') };
    if ((step.op === 'update_rows' || step.op === 'delete_rows') && !where) {
        return { muted: t('automation_canvas.table_guard', 'add a condition — without one this changes every row') };
    }
    return `${verb} ${name}${where}`;
}

/**
 * A knowledge write, in the order the author needs to see it: WHERE it lands,
 * and whether it will keep leaving new documents behind.
 *
 * The sourceUri line earns its place on the card. Without one, an automation that
 * runs nightly writes a new document every night and nothing about the
 * knowledge base says why it grew — and that is invisible until somebody opens
 * the base months later.
 */
export function knowledgeWriteSummary(step: NodeStep, { kbNameById, t = english }: { kbNameById?: Record<string, string>; t?: TFn } = {}) {
    if (!step.knowledgeBaseId) return { muted: t('automation_canvas.no_kb', 'no knowledge base picked yet') };
    // The name is ENRICHMENT, not a requirement. An absent one usually means
    // the catalog has not arrived yet, so "a knowledge base you can no longer
    // see" would be a card accusing the author of something on every first
    // paint. Say the true, less specific thing instead.
    const name = kbNameById?.[step.knowledgeBaseId] || null;
    const where = name || t('automation_canvas.kb', 'a knowledge base');
    if (!String(step.content || '').trim()) return { muted: t('automation_canvas.kb_empty', 'nothing to write into {name} yet', { name: where }) };
    return t('automation_canvas.kb_save', 'Save into {name}', { name: where });
}

export function summarizeSummary(step: NodeStep, { stepLabelById, t = english }: ListOptions = {}) {
    if (!step.arrayRef) return { muted: t('automation_canvas.empty_list', 'no list picked yet') };
    const op = step.op || 'sum';
    // count ignores the field entirely — saying "Count of Amount" would be a lie.
    const source = listName(step.arrayRef, stepLabelById);
    if (op === 'count') return t('automation_canvas.sum_count', 'How many items in {source}', { source });
    if (!step.field) return { muted: t('automation_canvas.sum_hint', 'pick which field to add up') };
    const field = humanizeFieldKey(step.field);
    switch (op) {
        case 'avg': return t('automation_canvas.sum_avg', 'Average of {field} · from {source}', { field, source });
        case 'min': return t('automation_canvas.sum_min', 'Lowest of {field} · from {source}', { field, source });
        case 'max': return t('automation_canvas.sum_max', 'Highest of {field} · from {source}', { field, source });
        case 'sum': return t('automation_canvas.sum_sum', 'Total of {field} · from {source}', { field, source });
        default: return `${op} of ${field} · from ${source}`;
    }
}

/**
 * "PDF · from step 3" — the format, and where the text comes from. A step with
 * no content bound yet says so, because that is the one thing that stops it
 * producing anything.
 */
export function generateDocumentSummary(step: NodeStep, { t = english }: { t?: TFn } = {}) {
    const kind = step.format === 'docx' ? 'Word' : 'PDF';
    if (!step.content) return { muted: t('automation_canvas.no_text', '{kind} — no text chosen yet', { kind }) };
    return fileKindSummary(step, kind, t);
}

/** "PDF · Report · Corporate, no logo": the file kind, its name and the look chosen for it. */
function fileKindSummary(step: NodeStep, kind: string, t: TFn): string {
    const name = step.fileName || step.title;
    const look = step.preset || step.logo === 'none' ? ` · ${step.preset || ''}${step.preset && step.logo === 'none' ? ', ' : ''}${step.logo === 'none' ? t('automation_canvas.no_logo', 'no logo') : ''}` : '';
    return `${name ? `${kind} · ${name}` : kind}${look}`;
}

function slideVisual(step: NodeStep, chart: { type?: string } | null, t: TFn): string {
    if (chart) return ` · ${t('automation_canvas.slide_chart', '{type} chart', { type: chart.type || 'column' })}`;
    if (step.stats) return ` · ${t('automation_canvas.kpi_tiles', 'KPI tiles')}`;
    return step.layout === 'timeline' ? ` · ${t('automation_canvas.timeline', 'timeline')}` : '';
}

/** "Omzet" / "one per item" — the slide's title, or what it still needs. */
export function slideSummary(step: NodeStep, { t = english }: { t?: TFn } = {}) {
    const chart = step.chart && typeof step.chart === 'object' ? step.chart : null;
    const has = [step.title, step.content, step.image].some(value => value?.trim()) || chart || step.stats;
    if (!has) return { muted: t('automation_canvas.no_title_content', 'no title or content yet') };
    const visual = slideVisual(step, chart, t);
    const per = step.forEach ? ` · ${t('automation_canvas.one_per_item', 'one per item')}` : '';
    return `${(step.title || '').trim() || t('automation_canvas.untitled', 'untitled')}${visual}${per}`;
}

function slidesEmpty(s: unknown): boolean {
    return s === undefined || s === null || (typeof s === 'string' && !s.trim()) || (Array.isArray(s) && s.length === 0);
}

/** "PowerPoint · Q3 review" — the file kind and its name, or what it still needs. */
export function presentationSummary(step: NodeStep, { t = english }: { t?: TFn } = {}) {
    const kind = step.format === 'pdf' ? 'PDF deck' : 'PowerPoint';
    if (slidesEmpty(step.slides)) return { muted: t('automation_canvas.no_slides', '{kind} — no slides chosen yet', { kind }) };
    return fileKindSummary(step, kind, t);
}

/**
 * "Factuur · 6 values" — which document, and how much of it is bound. A step
 * with no document chosen says so: that is the one thing that stops it
 * producing anything, and unlike the values it cannot be inferred from a card.
 *
 * The document's NAME is carried on the step as `documentName` when the picker
 * wrote one; a step the AI built has only the id, which is not worth showing —
 * the editor resolves it.
 */
export function fillDocumentSummary(step: NodeStep, { t = english }: { t?: TFn } = {}) {
    if (!step.documentId) return { muted: t('automation_canvas.no_document', 'no document chosen yet') };
    const bound = Object.keys(step.values || {}).length;
    const name = step.documentName || step.fileName || '';
    const values = bound ? (bound === 1 ? t('automation_canvas.value', '1 value') : t('automation_canvas.values', '{n} values', { n: bound })) : t('automation_canvas.nothing_bound', 'nothing bound yet');
    return name ? `${name} · ${values}` : `PDF · ${values}`;
}

/**
 * "datum · totaal · leverancier" — the fields the step pulls out, by name, so
 * two extraction cards under one loop read differently. Six names fit a card
 * line; past that the tail is counted rather than listed. A step with no named
 * field yet says so — that, and an unbound source, are the two things that
 * stop it extracting anything.
 */
export function dataExtractionSummary(step: NodeStep, { t = english }: { t?: TFn } = {}) {
    const names = (Array.isArray(step?.fields) ? step.fields : [])
        .map(f => (f && typeof f.name === 'string' ? f.name.trim() : ''))
        .filter(Boolean);
    if (!names.length) return { muted: t('automation_canvas.no_fields_yet', 'no fields yet') };
    const shown = names.slice(0, 6);
    const rest = names.length - shown.length;
    return rest > 0 ? `${shown.join(' · ')} · +${rest}` : shown.join(' · ');
}

export function approvalSummary(step: NodeStep, { t = english }: { t?: TFn } = {}) {
    const q = typeof step.prompt === 'string' ? step.prompt.trim().split('\n')[0].trim() : '';
    if (!q) return { muted: t('automation_canvas.no_question', 'no question yet') };
    return q.length > 60 ? `${q.slice(0, 59)}…` : q;
}

/**
 * The deadline chip. Mirrors the engine's resolution order
 * (approval.expiresInHours → legacy top-level → 7-day default) so the card
 * never claims a deadline the run would not enforce. 0 means no deadline.
 */
