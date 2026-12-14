import type { DataField } from './testsApi';
import type { Cells } from './dataTestForm';

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v);

function rowsIn(value: string): Row[] | null {
    if (!value.trim()) return [];
    try {
        const rows: unknown = JSON.parse(value);
        return Array.isArray(rows) && rows.every(isRow) ? rows : null;
    } catch {
        return null;
    }
}

function cellText(value: unknown): string {
    if (value == null) return '';
    return typeof value === 'string' ? value : JSON.stringify(value);
}

function columnValue(value: unknown, type: string): unknown {
    if (typeof value !== 'string' || type === 'string') return value;
    const text = value.trim();
    if (!text) return null;
    if (type === 'number') return Number(text.replace(',', '.'));
    if (type === 'boolean') return text === 'true' || text === 'false' ? text === 'true' : undefined;
    if (type === 'string[]' && !text.startsWith('[')) return text.split(',').map(s => s.trim());
    if (type === 'string[]' || (type === 'json' && (text.startsWith('[') || text.startsWith('{')))) return JSON.parse(text);
    return value;
}

/** Keep incomplete numbers in the editor until the owner saves. A missing cell is null in a shaped row. */
export function typedRows(value: string, fields: DataField[]): { value?: unknown; bad?: true } {
    if (!value.trim()) return {};
    const rows = rowsIn(value);
    if (!rows) return { bad: true };
    try {
        const typed: Row[] = [];
        for (const row of rows) {
            const values: Array<[string, unknown]> = [];
            for (const { key, type } of fields) {
                if (key === 'id') continue;
                const cell = columnValue(Object.hasOwn(row, key) ? row[key] : null, type);
                if (cell === undefined || (typeof cell === 'number' && !Number.isFinite(cell))) return { bad: true };
                values.push([key, cell]);
            }
            typed.push({ ...row, ...Object.fromEntries(values) });
        }
        return { value: typed };
    } catch {
        return { bad: true };
    }
}

function nextId(rows: Row[]) {
    const ids = new Set(rows.map(r => r.id));
    let n = rows.length + 1;
    while (ids.has(`row_${n}`)) n++;
    return `row_${n}`;
}

/** Preserve unshown keys and typed answers when a cell changes or one of several rows is removed. */
export function sampleGrid(value: string, fields: DataField[], idLabel: string) {
    const rows = rowsIn(value);
    if (!rows || !fields.length) return null;
    const columns = fields.some(field => field.key === 'id') ? fields : [...fields, { key: 'id', name: idLabel, type: 'string' }];
    const cells = rows.map(row => columns.map(c => cellText(row[c.key])));
    const changed = (next: Cells) => {
        const originals = new Map(cells.map((row, i) => [row, rows[i]]));
        const values = next.map((row, i) => {
            const unchanged = originals.get(row);
            if (unchanged) return unchanged;
            const before = rows[i];
            if (!before) return { id: nextId(rows) };
            const updates = columns.flatMap((column, j) => row[j] === cells[i][j] ? [] : [[column.key, row[j]]]);
            return { ...before, ...Object.fromEntries(updates) };
        });
        return JSON.stringify(values);
    };
    return { columns, cells, changed };
}
