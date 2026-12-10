/**
 * Switching a field to or from sensitive (core/dataEngine/sensitiveFields.mts) converts the rows already there:
 *
 *   on    a value in clear is sealed under the scope's key and gets its blind index
 *   off   a sealed value is opened and written back in clear, and its blind index cleared
 *
 * Reads accept both forms the whole time (stores/lib/sensitiveEngine.mts opens what is sealed, passes the rest), and
 * an exact filter matches a row in either form, so the table keeps working while this runs.
 *
 * RERUNNABLE BY CONSTRUCTION. What is left is read from the rows themselves (on: a value without an index; off: an
 * index still set), so there is no mark to lose: a run that stopped halfway, a restart or a second replica simply
 * continues. Each row is written compare-and-set on the value it read, so a live write in between wins and the row is
 * looked at again on the next pass. Batched by id.
 *
 * WHO RUNS IT. The save that switched the field starts it in the background, as the person who saved (the request's
 * scope session travels with it): on zero-knowledge without escrow that is the only way in. The table editor's status
 * request starts it again for rows that are left (a restart in between, a refusal). Background work (no session) gets
 * the key through escrow, or stops with the refusal and waits for the owner.
 */

import { createRequire } from 'node:module';
import { blindIndexColumn, SensitiveParam, type SensitiveSwitch } from '../core/dataEngine/sensitiveFields.mts';
import { isSealed, isScopeRefusal } from '../security/scopeSeal.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
interface Engine {
    query: (ownerId: string, entityId: string, sql: string, params?: unknown[]) => Promise<{ rows?: Row[] }>;
    exec: (ownerId: string, entityId: string, sql: string, params?: unknown[]) => Promise<unknown>;
    raw: { query: (ownerId: string, entityId: string, sql: string, params?: unknown[]) => Promise<{ rows?: Row[] }> };
}

export type ConversionKind = 'app' | 'datatable';
export interface ConversionTarget {
    kind: ConversionKind;
    /** The engine entity: an app id, or a datatable scope key (`user:<id>`, `org:<id>`). */
    entityId: string;
    /** The engine owner argument (the app owner; for a datatable the scope key again). */
    ownerId: string;
}
export interface FieldConversion { tableKey: string; fieldId: string; fieldKey: string; on: boolean }
export interface ConversionOutcome { converted: number; waiting: number; failed: number; remaining: number; refused?: string }

const BATCH = 200;
const engineOverrides: Partial<Record<ConversionKind, Engine>> = {};
const engineOf = (kind: ConversionKind): Engine => engineOverrides[kind] ?? nodeRequire(kind === 'app' ? './studioAppDbStore.js' : './datatableDbStore.js') as Engine;

export function __setEngineForTests(kind: ConversionKind, engine: Engine | null): void {
    if (engine) engineOverrides[kind] = engine;
    else delete engineOverrides[kind];
}
const log = (): { warn: (...a: unknown[]) => void; info: (...a: unknown[]) => void } => nodeRequire('../telemetry/log.js');

const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

function pendingWhere(field: FieldConversion): string {
    const col = qi(field.fieldKey);
    const bi = qi(blindIndexColumn({ id: field.fieldId }));
    return field.on ? `${col} IS NOT NULL AND ${bi} IS NULL` : `${bi} IS NOT NULL`;
}

/** Rows of this field still to convert. */
export async function remainingRows(target: ConversionTarget, field: FieldConversion): Promise<number> {
    const res = await engineOf(target.kind).raw.query(target.ownerId, target.entityId,
        `SELECT COUNT(*) AS n FROM ${qi(field.tableKey)} WHERE ${pendingWhere(field)}`, []);
    return Number(res?.rows?.[0]?.n) || 0;
}

/** The value of one row in clear: opened through the wrapped engine when it is sealed. */
async function plainOf(engine: Engine, target: ConversionTarget, field: FieldConversion, id: unknown): Promise<unknown> {
    const res = await engine.query(target.ownerId, target.entityId, `SELECT ${qi(field.fieldKey)} AS v FROM ${qi(field.tableKey)} WHERE "id" = ?`, [id]);
    return res?.rows?.[0]?.v;
}

async function convertRow(engine: Engine, target: ConversionTarget, field: FieldConversion, row: Row): Promise<'converted' | 'waiting' | 'changed'> {
    const col = qi(field.fieldKey);
    const bi = qi(blindIndexColumn({ id: field.fieldId }));
    const table = qi(field.tableKey);
    const stored = row.v;
    if (field.on) {
        const plain = isSealed(stored) ? await plainOf(engine, target, field, row.id) : stored;
        if (isSealed(plain)) return 'waiting';
        const text = String(plain);
        const res = await engine.exec(target.ownerId, target.entityId,
            `UPDATE ${table} SET ${col} = ?, ${bi} = ? WHERE "id" = ? AND ${col} = ?`,
            [new SensitiveParam('seal', field.fieldKey, text), new SensitiveParam('index', field.fieldKey, text), row.id, stored]);
        return changesOf(res) > 0 ? 'converted' : 'changed';
    }
    if (stored === null || stored === undefined || !isSealed(stored)) {
        const empty = stored === null || stored === undefined;
        const res = await engine.exec(target.ownerId, target.entityId,
            `UPDATE ${table} SET ${bi} = NULL WHERE "id" = ? AND ${empty ? `${col} IS NULL` : `${col} = ?`}`, empty ? [row.id] : [row.id, stored]);
        return changesOf(res) > 0 ? 'converted' : 'changed';
    }
    const plain = await plainOf(engine, target, field, row.id);
    if (isSealed(plain)) return 'waiting';
    const res = await engine.exec(target.ownerId, target.entityId,
        `UPDATE ${table} SET ${col} = ?, ${bi} = NULL WHERE "id" = ? AND ${col} = ?`, [plain, row.id, stored]);
    return changesOf(res) > 0 ? 'converted' : 'changed';
}

function changesOf(res: unknown): number {
    const r = res as { changes?: unknown; rowCount?: unknown } | null;
    return Number(r?.changes ?? r?.rowCount ?? 0) || 0;
}

/** Convert every row of one field that is left. Stops (and says why) on a key refusal. */
export async function convertField(target: ConversionTarget, field: FieldConversion): Promise<ConversionOutcome> {
    const engine = engineOf(target.kind);
    const out: ConversionOutcome = { converted: 0, waiting: 0, failed: 0, remaining: 0 };
    let cursor = '';
    for (;;) {
        const page = await engine.raw.query(target.ownerId, target.entityId,
            `SELECT "id", ${qi(field.fieldKey)} AS v FROM ${qi(field.tableKey)} WHERE ${pendingWhere(field)} AND "id" > ? ORDER BY "id" LIMIT ${BATCH}`, [cursor]);
        const rows = page?.rows ?? [];
        for (const row of rows) {
            try {
                const done = await convertRow(engine, target, field, row);
                if (done === 'converted') out.converted += 1;
                else out.waiting += 1;
            } catch (err) {
                if (isScopeRefusal(err)) {
                    out.refused = (err as { code?: string }).code;
                    out.remaining = await remainingRows(target, field);
                    return out;
                }
                out.failed += 1;
                log().warn(`[SensitiveColumns] row ${String(row.id)} of ${field.tableKey}.${field.fieldKey} not converted: ${(err as Error).message}`);
            }
        }
        if (rows.length < BATCH) break;
        cursor = String(rows[rows.length - 1]?.id);
    }
    out.remaining = await remainingRows(target, field);
    return out;
}

const running = new Map<string, Promise<ConversionOutcome>>();
const subjectOf = (target: ConversionTarget, field: FieldConversion): string => `${target.kind}:${target.entityId}:${field.tableKey}:${field.fieldId}:${field.on ? 'on' : 'off'}`;

/** Start (or join) the conversion of one field in the background; one run per field per process. */
export function startFieldConversion(target: ConversionTarget, field: FieldConversion): Promise<ConversionOutcome> {
    const subject = subjectOf(target, field);
    const current = running.get(subject);
    if (current) return current;
    const run = convertField(target, field).catch((err: Error): ConversionOutcome => {
        log().warn(`[SensitiveColumns] converting ${field.tableKey}.${field.fieldKey} stopped: ${err.message}`);
        return { converted: 0, waiting: 0, failed: 1, remaining: -1 };
    }).finally(() => running.delete(subject));
    running.set(subject, run);
    return run;
}

export function isConverting(target: ConversionTarget, field: FieldConversion): boolean {
    return running.has(subjectOf(target, field));
}

/** What a save switched: start each conversion in the background (never awaited by the save). */
export function startSensitiveConversions({ kind, appId, entityId, ownerId, switches }: {
    kind: ConversionKind; appId?: string; entityId?: string; ownerId: string; switches: readonly SensitiveSwitch[];
}): Promise<ConversionOutcome[]> {
    const entity = kind === 'app' ? String(appId) : String(entityId);
    const target: ConversionTarget = { kind, entityId: entity, ownerId: kind === 'app' ? ownerId : entity };
    return Promise.all(switches.map((s) => startFieldConversion(target, { tableKey: s.tableKey, fieldId: s.fieldId, fieldKey: s.fieldKey, on: s.on })));
}

export interface FieldStatus { fieldId: string; fieldKey: string; sensitive: boolean; remaining: number; converting: boolean }

/**
 * Where the conversion of every field with a blind index of one table stands, for the table editor. A field with rows
 * left and no run going gets one started, as the asker: this is how a conversion the server could not do on its own
 * (zero-knowledge, automations off) finishes in its owner's session.
 */
export async function tableConversionStatus(target: ConversionTarget, table: { key?: unknown; fields?: unknown }): Promise<FieldStatus[]> {
    const fields = Array.isArray(table.fields) ? table.fields as Array<{ id?: unknown; key?: unknown; sensitive?: unknown; blindIndex?: unknown }> : [];
    const out: FieldStatus[] = [];
    for (const f of fields) {
        if (!f || typeof f.id !== 'string' || (f.sensitive !== true && f.blindIndex !== true)) continue;
        const field: FieldConversion = { tableKey: String(table.key), fieldId: f.id, fieldKey: String(f.key), on: f.sensitive === true };
        let remaining = 0;
        try {
            remaining = await remainingRows(target, field);
        } catch (err) {
            log().warn(`[SensitiveColumns] status of ${field.tableKey}.${field.fieldKey}: ${(err as Error).message}`);
        }
        if (remaining > 0 && !isConverting(target, field)) void startFieldConversion(target, field);
        out.push({ fieldId: f.id, fieldKey: field.fieldKey, sensitive: field.on, remaining, converting: isConverting(target, field) });
    }
    return out;
}
