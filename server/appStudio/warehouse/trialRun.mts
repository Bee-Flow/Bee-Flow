/**
 * A trial run of a source: its first page read and mapped exactly as a load would map it
 * (rawRows.mts), without writing a row. It answers how many rows would be written, how many
 * would be rejected and why (per field and reason, counted), and whether the key of the load is
 * in the source at all. The wizard's review and app_run_data_job { mode: "trial" } show it before
 * anything is saved or loaded.
 */

import { REJECT_REASONS, keyOfRow, mapRow, rejectCodeOf, type RawField, type RejectCode } from './rawRows.mts';
import type { SourceReader } from './loadRun.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A reason rows would be refused, counted: `code` is what the screen translates, `reason` its English. */
export type TrialReject = { field: string; reason: string; code: RejectCode | null; count: number };
export type Trial = { read: number; more: boolean; rows: number; rejected: number; rejects: TrialReject[]; missingKey: string[]; sample: Obj[] };

/** The key fields no row of the page holds at all (a load would fail with key_missing). */
function missingKeyFields(rows: readonly Obj[], keyFields: readonly string[]): string[] {
    return rows.length ? keyFields.filter((k) => !rows.some((r) => k in r)) : [];
}

/** Read the first page (at most `max` rows; 0: all of it) and map it as a load would. */
export async function trialRead(read: SourceReader, fields: readonly RawField[], load: Obj, max: number): Promise<Trial> {
    const page = await read(null, null);
    const all = (Array.isArray(page.rows) ? page.rows : []).filter(isObject);
    const rows = max > 0 ? all.slice(0, max) : all;
    const keyFields = Array.isArray(load.key) ? load.key.map(String) : [];
    const missingKey = missingKeyFields(rows, keyFields);
    const counts = new Map<string, TrialReject>();
    const count = (field: string, reason: string) => {
        const id = `${field}\u0000${reason}`;
        const c = counts.get(id) ?? { field, reason, code: rejectCodeOf(reason), count: 0 };
        c.count += 1;
        counts.set(id, c);
    };
    const sample: Obj[] = [];
    let ok = 0;
    for (const row of rows) {
        const key = keyOfRow(row, keyFields);
        if (key === null) { count(keyFields[0] ?? '', REJECT_REASONS.key_empty); continue; }
        const mapped = mapRow(fields, row, key);
        if ('rejects' in mapped) { for (const r of mapped.rejects) count(r.field, r.reason); continue; }
        ok += 1;
        if (sample.length < 200) sample.push(mapped.values);
    }
    const rejects = [...counts.values()];
    return { read: rows.length, more: page.next !== null || all.length > rows.length, rows: ok, rejected: rows.length - ok, rejects, missingKey, sample };
}
