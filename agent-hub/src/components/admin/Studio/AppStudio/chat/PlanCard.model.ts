import { ROW_ID } from './PlanCard.rowId';
import type { PlanRow, PlanDraft } from './PlanCard.types';

/**
 * The plan card's row model: how the model-authored artifact is read, renamed,
 * keyed and normalised. Pure; PlanCard.tsx is the view over it.
 */

// ---- shape-tolerant accessors -------------------------------------------------
export const labelOf = (row: PlanRow | null | undefined, ...keys: string[]) => {
    if (typeof row === 'string') return row;
    if (row && typeof row === 'object') {
        for (const k of keys) if (typeof row[k] === 'string' && row[k]) return row[k];
    }
    return '';
};
/** Rename a row, preserving its object shape (or staying a bare string). */
export const renameRow = (row: PlanRow, value: string, key: string): PlanRow => {
    if (typeof row === 'string' || !row || typeof row !== 'object') return value;
    return { ...row, [key]: value };
};

/** What a field's box shows: its raw key while being edited (even when empty), else the name. */
export const fieldText = (row: PlanRow): string => (row && typeof row === 'object' && typeof row.key === 'string' ? row.key : labelOf(row, 'key', 'name'));

/**
 * WHICH FIELD IS THE ROW'S IDENTITY.
 *
 * The approved artifact is bounded server-side (builderTools.boundPlanArtifact)
 * before the model ever sees it, and that bounder keeps a fixed set of keys per
 * list and DROPS any row missing its identity one:
 *
 *   tables   → key (+ name)          fields → key (+ type, options, relationTo)
 *   roles    → key (+ label)         screens/datasets → name
 *
 * This card was editing `name` on all of them. On screens and datasets that is
 * the right field; on tables, fields and roles it is a field the bounder does
 * not read — so renaming a role did nothing, and every row ADDED here vanished
 * on approval for having no key. Both silently: the card still showed the edit,
 * and the app was built from the plan as the model had written it.
 */
export const IDENTITY = { tables: 'name', fields: 'key', roles: 'label', screens: 'name', datasets: 'name' };

/** A key the bounder will keep, in the shape the model emits them. */
export function slugKey(value: string) {
    const slug = String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40);
    return slug || `item_${(rowSeq += 1)}`;
}

// Stable React keys. Rows are edited in place, so an index key hands a deleted
// row's live state — a half-typed "Add field" — to whatever row slides up into
// its slot. Each object row carries a client-only id under a SYMBOL: object
// spread (renameRow, setTableFields) preserves it, while JSON.stringify drops
// it, so the artifact that reaches the server stays exactly as the model wrote
// it. Bare-string rows have nowhere to hold an id and keep the index.
let rowSeq = 0;
export const tagRow = (row: PlanRow): PlanRow => (row && typeof row === 'object' && !row[ROW_ID]
    ? { ...row, [ROW_ID]: `row${(rowSeq += 1)}` }
    : row);
const tagRows = (list: unknown): PlanRow[] => (Array.isArray(list) ? list.map(tagRow) : []);
export const rowKey = (row: PlanRow, i: number) => (row && typeof row === 'object' && row[ROW_ID]) || `i${i}`;

export function normalizePlan(plan: unknown): PlanDraft {
    const p = (plan && typeof plan === 'object' ? plan : {}) as Record<string, unknown>;
    return {
        // Anything else the model emitted (actions, phases, baseTemplateId…)
        // rides along untouched so the approved artifact stays complete — the
        // normalized fields below override its editable slices.
        ...p,
        title: typeof p.title === 'string' ? p.title : '',
        summary: typeof p.summary === 'string' ? p.summary : '',
        tables: tagRows(p.tables).map((t) => (t && typeof t === 'object' && Array.isArray(t.fields)
            ? { ...t, fields: tagRows(t.fields) }
            : t)),
        roles: tagRows(p.roles),
        datasets: tagRows(p.datasets),
        screens: tagRows(p.screens),
        openQuestions: Array.isArray(p.openQuestions) ? p.openQuestions : [],
    };
}
