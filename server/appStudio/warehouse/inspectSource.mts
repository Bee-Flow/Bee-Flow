/**
 * Inspecting a source: its first page (at most STUDIO_WH_INSPECT_ROWS rows, default 200), read
 * once, and what can be said about it without loading anything:
 *
 *   columns          per column the type its values suggest and a profile (how many rows fill it,
 *                    how many distinct values): counts only
 *   keyCandidates    columns (or pairs) filled in every row and unique: a load key
 *   cursorCandidates date, time or number columns filled in every row: an incremental cursor
 *   classification   the columns that hold personal data, by their values (the PII guard, one
 *                    request per text or JSON column) and by their names
 *                    (core/privacy/personalColumns.js); the kind and how sure, never a value. A
 *                    filled text or JSON column the guard could not read (no guard, a degraded one,
 *                    an error) counts as personal (`by: "unscanned"`), and the answer says the scan
 *                    was not available (`scanUnavailable`).
 *
 * inspectRead holds the rows as read; nobody gets them like that. The AI and the owner's wizard
 * both get inspectForAi: the same columns and classification, and at most STUDIO_WH_AI_ROWS rows
 * through aiDataPayload.mts, with every personal column as a profile only. Which columns are
 * personal has one answer (`Reader`):
 *   - what the guard found in the values and what a column's name says, always;
 *   - the subject fields of the raw table: the columns the owner marked personal;
 *   - a column the guard could not read counts as personal for the AI here; once loaded, the raw
 *     table's subject fields are the answer the owner gave. The owner sees its values: the owner
 *     can read them in the table anyway, and needs them to check the file was read right.
 */

import { createRequire } from 'node:module';

import { aiDataPayload, aiRowCap, personalColumnsOf, type Payload, type PayloadDeps, type PersonalKinds } from './aiDataPayload.mts';
import type { SourceReader } from './loadRun.mts';
import { detectFormat, type ValueFormat } from './valueFormats.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Rows an inspection reads for its profile and candidates (STUDIO_WH_INSPECT_ROWS, default 200; 0: the whole first page). */
export function inspectRows(): number {
    return envInt('STUDIO_WH_INSPECT_ROWS', 200, { min: 0 });
}

/**
 * One column of an inspection. `format`: how its values write a date or a number when that is not
 * the plain way ("10-01-2026" day first, "6588,83" with a decimal comma); `formatAmbiguous`: the
 * values fit day first as well as month first (or a point as well as a comma), so the owner chooses.
 */
export type InspectColumn = {
    key: string; type: string; filled: number; distinct: number; keyCandidate: boolean; cursorCandidate: boolean; personal?: string;
    format?: ValueFormat; formatAmbiguous?: boolean;
};
export type Classified = { key: string; kind: string; by: string; confidence: string };
export type Inspection = {
    read: number; more: boolean; columns: InspectColumn[]; keyCandidates: string[][]; cursorCandidates: string[];
    classification: Classified[]; rows: Obj[];
    /** The text and JSON columns the guard could not read: they count as personal. */
    scanUnavailable?: { columns: string[]; note: string };
    /** Columns whose name the table keeps for itself ("id"), kept under another key ("source_id"). */
    renamed?: Array<{ from: string; to: string }>;
};

/** A guard request over one column's text, all categories; null when there is no guard. */
export type Scan = (text: string) => Promise<{ degraded?: boolean; entities?: unknown } | null>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
// A leading zero is a code or a phone number ("0612345678", "0123"), not a number: only "0" itself.
const NUMBER_RE = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const CHANGE_HINT_RE = /(updated|modified|changed|gewijzigd|aangepast|mutat|versie|version|revision|timestamp)/i;
const CURSOR_HINT_RE = /(_at$|_on$|datum|date)/i;
const cursorPriority = (name: string): number => CHANGE_HINT_RE.test(name) ? 2 : Number(CURSOR_HINT_RE.test(name));

const cellText = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function typeOfValue(v: unknown): string {
    if (typeof v === 'number') return 'number';
    if (typeof v === 'boolean') return 'bool';
    if (v instanceof Date) return 'datetime';
    if (typeof v === 'object') return 'json';
    const s = String(v).trim();
    if (NUMBER_RE.test(s)) return 'number';
    if (DATE_RE.test(s)) return 'date';
    if (DATETIME_RE.test(s) && Number.isFinite(Date.parse(s))) return 'datetime';
    return 'text';
}

/** The type a column's values suggest: one type for every filled value, else text. */
function columnType(values: unknown[]): string {
    const types = new Set(values.map(typeOfValue));
    if (types.size === 1) return [...types][0];
    if (types.size === 2 && types.has('date') && types.has('datetime')) return 'datetime';
    return 'text';
}

/** What text values written another way say: a number with a decimal comma, a date day first. */
function writtenFormat(values: readonly unknown[], plain: string): { type: string; format?: ValueFormat; formatAmbiguous?: boolean } {
    if (plain !== 'text' || !values.every((v) => typeof v === 'string')) return { type: plain };
    const found = detectFormat(values as string[]);
    if (!found) return { type: plain };
    return { type: found.type, format: found.format, ...(found.ambiguous ? { formatAmbiguous: true } : {}) };
}

function columnOf(rows: readonly Obj[], key: string): InspectColumn {
    const values = rows.map((r) => r[key]).filter((v) => cellText(v) !== '');
    const distinct = new Set(values.map(cellText)).size;
    const { type, format, formatAmbiguous } = writtenFormat(values, values.length ? columnType(values) : 'text');
    const full = rows.length > 0 && values.length === rows.length;
    // A cursor goes back to the source as it was written: only a plainly written one compares.
    const plain = !format || format.date === 'ymd';
    return {
        key, type, filled: values.length, distinct,
        keyCandidate: full && distinct === rows.length && type !== 'json',
        cursorCandidate: full && plain && ['date', 'datetime', 'number'].includes(type),
        ...(format ? { format } : {}), ...(formatAmbiguous ? { formatAmbiguous } : {}),
    };
}

/** Pairs of columns that are filled everywhere and unique together, when no single column is. */
function pairCandidates(rows: readonly Obj[], columns: InspectColumn[]): string[][] {
    const full = columns.filter((c) => c.filled === rows.length && c.type !== 'json').slice(0, 8);
    const out: string[][] = [];
    for (let i = 0; i < full.length && out.length < 3; i++) {
        for (let j = i + 1; j < full.length && out.length < 3; j++) {
            const seen = new Set(rows.map((r) => JSON.stringify([cellText(r[full[i].key]), cellText(r[full[j].key])])));
            if (seen.size === rows.length) out.push([full[i].key, full[j].key]);
        }
    }
    return out;
}

/**
 * The columns of the rows, in the order they first appear. A `_bf_` key is the warehouse's own (a
 * file source's row number): never a column, a key or a cursor to propose.
 */
function keysOf(rows: readonly Obj[]): string[] {
    const keys: string[] = [];
    for (const r of rows) for (const k of Object.keys(r)) if (!k.startsWith('_bf_') && !keys.includes(k)) keys.push(k);
    return keys.slice(0, 1000);
}

/** The personal columns by values (the guard) and by names, merged as personalColumns.js does. */
export async function classifyColumns(rows: readonly Obj[], columns: readonly InspectColumn[], scan: Scan | null): Promise<Classified[]> {
    const pc = nodeRequire('../../core/privacy/personalColumns') as {
        byValue: (i: { fields: unknown[]; rows: unknown[] }, o: { scan: Scan | null }) => Promise<{ columns: unknown[]; scanned: string[] } | null>;
        mergeDetections: (i: { fields: unknown[]; byValue: unknown[] | null; scanned: string[] | null }) => { columns: Array<{ key: string; kind: string; by: string; confidence: string }> };
        kindFromName: (f: unknown) => string | null;
    };
    // The guard reads a column as it was read, not as its proposed type: a JSON column (a REST
    // source nests objects) and a text column proposed as a date or a number because of how it is
    // written ("12-03-1985", "1.234,56") are text to the guard, and count as unchecked without it.
    const fields = columns.map((c) => ({ key: c.key, name: c.key, type: readAs(c) }));
    const textRows = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' ? v : cellText(v)])));
    let values: { columns: unknown[]; scanned: string[] } | null = null;
    try { values = scan ? await pc.byValue({ fields, rows: textRows }, { scan }) : null; } catch { values = null; }
    const merged = pc.mergeDetections({ fields, byValue: values ? values.columns : null, scanned: values ? values.scanned : null });
    const out = merged.columns.map((c) => ({ key: c.key, kind: c.kind, by: c.by, confidence: c.confidence }));
    // A column the guard found nothing in still counts by its name (an e-mail column the guard
    // missed stays a profile): for what reaches the AI, a false positive costs less than a leak.
    const found = new Set(out.map((c) => c.key));
    for (const f of fields) {
        const kind = found.has(f.key) ? null : pc.kindFromName(f);
        if (kind) { out.push({ key: f.key, kind, by: 'name', confidence: 'unweighed' }); found.add(f.key); }
    }
    // A filled text or JSON column the guard could not read (no guard, a degraded guard, an error)
    // counts as personal: "nothing found" is not what happened, so its values go as a profile.
    const scanned = new Set(values ? values.scanned : []);
    for (const c of columns) {
        if (found.has(c.key) || scanned.has(c.key) || c.filled === 0 || readAs(c) !== 'text') continue;
        out.push({ key: c.key, kind: 'personal', by: UNSCANNED, confidence: 'unweighed' });
    }
    return out;
}

/** The `by` of a column that counts as personal because the guard could not read it. */
export const UNSCANNED = 'unscanned';

/** How the guard reads a column: text for text, JSON and text written as a date or number (`format`). */
const readAs = (c: InspectColumn): string => (c.type === 'json' || c.format ? 'text' : c.type);

/** Read the source's first page and describe it (the header says what). */
export async function inspectRead(read: SourceReader, scan: Scan | null, max = inspectRows()): Promise<Inspection> {
    const page = await read(null, null);
    const all = (Array.isArray(page.rows) ? page.rows : []).filter(isObject);
    const rows = max > 0 ? all.slice(0, max) : all;
    const columns = keysOf(rows).map((k) => columnOf(rows, k));
    const classification = await classifyColumns(rows, columns, scan);
    const kinds = new Map(classification.map((c) => [c.key, c.kind]));
    for (const c of columns) if (kinds.has(c.key)) c.personal = kinds.get(c.key);
    const singles = columns.filter((c) => c.keyCandidate).map((c) => [c.key]);
    const cursors = columns.filter((c) => c.cursorCandidate).map((c) => c.key);
    cursors.sort((a, b) => cursorPriority(b) - cursorPriority(a));
    const unscanned = classification.filter((c) => c.by === UNSCANNED).map((c) => c.key);
    return {
        read: rows.length, more: page.next !== null || all.length > rows.length, columns,
        keyCandidates: singles.length ? singles.slice(0, 5) : pairCandidates(rows, columns),
        cursorCandidates: cursors.slice(0, 5), classification, rows,
        ...(unscanned.length ? { scanUnavailable: { columns: unscanned, note: SCAN_UNAVAILABLE_NOTE } } : {}),
        ...(page.renamed?.length ? { renamed: page.renamed } : {}),
    };
}

const SCAN_UNAVAILABLE_NOTE = 'The personal data scan was not available for these columns, so they count as personal: their values go as a profile only.';

/** Who reads: the AI, or the owner in the wizard and the source panel. */
export type Reader = 'ai' | 'owner';

/** The person columns of a classification for a reader (the header says which). */
function personalFor(classification: readonly Classified[], target: unknown, reader: Reader): PersonalKinds {
    const out: PersonalKinds = personalColumnsOf(target, { names: true });
    for (const c of classification) if (!(c.by === UNSCANNED && reader === 'owner')) out[c.key] = c.kind;
    return out;
}

/** The person columns of an inspection: what it classified, and the subject fields of the target table. */
export function inspectionPersonal(insp: Inspection, target: unknown, reader: Reader = 'ai'): PersonalKinds {
    return personalFor(insp.classification, target, reader);
}

/** The person columns of rows that were not inspected (a trial's sample): the target's, and what the guard finds in them. */
export async function personalOfRows(rows: readonly Obj[], target: unknown, scan: Scan | null, reader: Reader = 'ai'): Promise<PersonalKinds> {
    const columns = keysOf(rows).map((k) => columnOf(rows, k));
    return personalFor(await classifyColumns(rows, columns, scan), target, reader);
}

export type AiInspection =Omit<Inspection, 'rows'> & { rows: Obj[]; personalColumns?: Payload['personalColumns']; shield?: Payload['shield'] };

/** The inspection as the AI may read it: counts and kinds, and a few rows with every person column as a profile. */
export async function inspectForAi(insp: Inspection, o: { appId: string; ownerId: string; orgId: string | null; tool: string; target: unknown; optInIds: string[]; reader?: Reader }, deps: PayloadDeps): Promise<AiInspection> {
    const p = await aiDataPayload({
        tool: o.tool, appId: o.appId, ownerId: o.ownerId, orgId: o.orgId, rows: insp.rows,
        personal: inspectionPersonal(insp, o.target, o.reader ?? 'ai'), maxRows: aiRowCap(), optInIds: o.optInIds,
        // The organisation's Privacy Shield is about what reaches the AI: the owner's own preview is not shielded
        // (its text cells would go blank with no sentence on the screen); person columns stay a profile.
        shield: o.reader !== 'owner',
    }, deps);
    const { rows: _all, ...rest } = insp;
    return { ...rest, rows: p.rows, ...(p.personalColumns ? { personalColumns: p.personalColumns } : {}), ...(p.shield ? { shield: p.shield } : {}) };
}
