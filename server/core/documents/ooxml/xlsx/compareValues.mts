/**
 * Two versions of a workbook compared by their values (./valuesJob.mts gives each): what the model needs to say
 * whether totals stayed the same since the person's original, in a few lines.
 *
 *   compareValues(before, after, labels) -> lines:
 *     "compare Kwartaal.xlsx v3 with v1 (the person's original)"
 *     "values: 2 cells changed: 'Q3'!E3 1134.7 → 1000; 'Q3'!E4 1836.77 → 2000"
 *     "formula results: 118 the same, 3 changed: 'Q3'!F3 238.29 → 210; …"
 *     "sheets added: Notes" / "sheets removed: Old"
 *   At most LISTED cells are named per line; the counts are always whole.
 */
import { quoteSheet } from './sheetRef.mts';
import type { SheetValues, WorkbookValues } from './valuesJob.mts';

export const LISTED = 8;

interface Change { ref: string; from: string; to: string }

const shown = (v: string): string => (v === '' ? '(empty)' : v.length > 30 ? `"${v.slice(0, 29)}…"` : Number.isFinite(Number(v)) ? v : `"${v}"`);
const line = (changes: readonly Change[]): string => {
    const named = changes.slice(0, LISTED).map((c) => `${c.ref} ${shown(c.from)} → ${shown(c.to)}`).join('; ');
    return changes.length > LISTED ? `${named}; and ${changes.length - LISTED} more` : named;
};

/** The cells of one sheet whose value differs, split into plain values and formula results. */
function sheetChanges(a: SheetValues, b: SheetValues): { values: Change[]; formulas: Change[]; sameFormulas: number } {
    const values: Change[] = [];
    const formulas: Change[] = [];
    const isFormula = new Set([...a.formulas, ...b.formulas]);
    let sameFormulas = 0;
    for (const ref of new Set([...Object.keys(a.cells), ...Object.keys(b.cells)])) {
        const from = a.cells[ref] ?? '';
        const to = b.cells[ref] ?? '';
        const formula = isFormula.has(ref);
        if (from === to) { if (formula) sameFormulas += 1; continue; }
        (formula ? formulas : values).push({ ref: `${quoteSheet(b.name)}!${ref}`, from, to });
    }
    return { values, formulas, sameFormulas };
}

export function compareValues(before: WorkbookValues, after: WorkbookValues, labels: { file: string; version: number; against: number; original: boolean }): string[] {
    const names = (w: WorkbookValues) => new Map(w.sheets.map((s) => [s.name.toLowerCase(), s]));
    const [a, b] = [names(before), names(after)];
    const values: Change[] = [];
    const formulas: Change[] = [];
    let same = 0;
    for (const [key, sheet] of b) {
        const old = a.get(key);
        if (!old) continue;
        const d = sheetChanges(old, sheet);
        values.push(...d.values);
        formulas.push(...d.formulas);
        same += d.sameFormulas;
    }
    const out = [`compare ${labels.file} v${labels.version} with v${labels.against}${labels.original ? ' (the person\'s original)' : ''}`];
    out.push(values.length ? `values: ${values.length} cell${values.length === 1 ? '' : 's'} changed: ${line(values)}` : 'values: none changed');
    out.push(`formula results: ${same} the same${formulas.length ? `, ${formulas.length} changed: ${line(formulas)}` : ', none changed'}`);
    const added = [...b.keys()].filter((k) => !a.has(k)).map((k) => b.get(k)?.name);
    const removed = [...a.keys()].filter((k) => !b.has(k)).map((k) => a.get(k)?.name);
    if (added.length) out.push(`sheets added: ${added.join(', ')}`);
    if (removed.length) out.push(`sheets removed: ${removed.join(', ')}`);
    if (before.truncated || after.truncated) out.push('only the first cells were compared: the workbook is very large');
    return out;
}
