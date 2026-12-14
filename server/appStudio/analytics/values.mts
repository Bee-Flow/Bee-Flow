/** Reject partial or ambiguous inputs rather than turning a missing number into zero. */
export type Row = Record<string, unknown>;
export type AnalysisMapping = (step: Row) => { source: Row; fields: string[] };
export const MAX_ROWS = 5_000;
export const MAX_DETAILS = 100;
const LOCAL_KINDS = new Set(['forecast', 'predict', 'detect_anomalies', 'optimize']);
export const isLocalAnalysis = (kind: unknown) => typeof kind === 'string' && LOCAL_KINDS.has(kind);

export class AnalysisError extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

export function refuse(code: string, message: string): never {
    throw new AnalysisError(code, message);
}

export const isRow = (item: unknown): item is Row => item !== null && typeof item === 'object' && !Array.isArray(item);
export const missing = (v: unknown) => v == null || (typeof v === 'string' && !v.trim());

export function requireRows(rows: unknown): asserts rows is Row[] {
    if (!Array.isArray(rows) || !rows.length) refuse('analysis_empty', 'No matching rows. Add data or check the filters.');
    if (rows.length > MAX_ROWS) tooMany();
    if (!rows.every(isRow)) refuse('analysis_rows', 'Use a list of records with named fields.');
}

export function tooMany(): never {
    refuse('analysis_limit', 'This analysis needs the complete selection. Filter or aggregate the data to fit the row limit (up to 5,000).');
}

export function cell(row: Row, key: string): unknown {
    if (!Object.hasOwn(row, key)) refuse('analysis_field', 'One of the selected fields is missing or unavailable. Check the field mapping.');
    return row[key];
}

export function numeric(value: unknown): number {
    const text = typeof value === 'string' && value.length <= 64 ? value.trim() : '';
    const prefix = text.slice(0, 2).toLowerCase();
    const n = text && !['0x', '0b', '0o'].includes(prefix) ? Number(text) : value;
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 1e12) {
        refuse('analysis_number', 'Use finite numbers between −1 trillion and 1 trillion with no empty cells.');
    }
    return n;
}

export function nameOf(row: Row, key: string): string {
    const name = cell(row, key);
    const text = typeof name === 'string' || typeof name === 'number' ? String(name).trim() : '';
    if (!text || text.length > 120) refuse('analysis_label', 'Use non-empty text or number labels of at most 120 characters.');
    return text;
}

export function rowLabel(row: Row, key: string | undefined, index: number): string {
    return key ? nameOf(row, key) : String(index + 1);
}

export function rounded(value: number): number {
    if (!Number.isFinite(value)) refuse('analysis_range', 'The values exceed the supported range. Check units or rescale the data.');
    return Number(value.toPrecision(12));
}

/** Deterministic order, also on servers with a different locale. */
export const compare = (a: string, b: string): number => Number(a > b) - Number(a < b);
export const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
