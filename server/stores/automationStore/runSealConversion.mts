/**
 * The run history written before ./runSeal.mts sealed it: step input and output in automation_run_steps and the
 * full copies in automation_run_full_outputs, and the captured input of a test fixture (automation_test_fixtures), still in clear. This seals them under the run's scope, the same as a
 * new write (migrations/automation-run-seal-2026-12.js runs it from boot).
 *
 * What is left is read from the data itself (a value that is not an envelope), so the job needs no marks and a rerun
 * picks up where the last one stopped. Each row is written compare-and-set: a row that changed in between is left
 * for the next run. A run whose key the server cannot use now (a zero-knowledge owner without escrow and no session)
 * is skipped and counted as waiting; any other failure is counted as failed.
 */

import { createRequire } from 'node:module';
import { isScopeRefusal } from '../../security/scopeSeal.mts';
import { sealFixtureJson, sealFullOutput, sealStepJson, type StepRef } from './runSeal.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
export interface Db {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null>;
    run: (sql: string, params?: unknown[]) => Promise<{ rowCount?: number | null } | unknown>;
}
export interface ConversionOut { converted: number; waiting: number; failed: number; remaining: number }

const BATCH = 200;
const CLEAR_STEP = `((input_json IS NOT NULL AND input_json::text NOT LIKE '"e2.%' AND input_json::text <> 'null')
                  OR (output_json IS NOT NULL AND output_json::text NOT LIKE '"e2.%' AND output_json::text <> 'null'))`;
const CLEAR_FIXTURE = `input_json::text NOT LIKE '"e2.%'`;
const CLEAR_FULL = `substring(output_gz from 1 for 4) <> '\\x42464532'::bytea`;

const defaultDb = (): Db => nodeRequire('../../db.js') as Db;
const changed = (r: unknown): boolean => Number((r as { rowCount?: number } | null)?.rowCount ?? 1) > 0;
const needsSeal = (text: unknown): text is string => typeof text === 'string' && text !== 'null' && !text.startsWith('"e2.');

function tally(out: ConversionOut, err: unknown): void {
    if (isScopeRefusal(err)) out.waiting += 1;
    else out.failed += 1;
}

async function convertSteps(db: Db, out: ConversionOut): Promise<void> {
    let after: [string, string, number] = ['', '', 0];
    for (;;) {
        const rows = await db.getAll(
            `SELECT run_id, step_id, attempts, input_json::text AS i, output_json::text AS o FROM automation_run_steps
              WHERE ${CLEAR_STEP} AND (run_id, step_id, attempts) > ($1, $2, $3)
              ORDER BY run_id, step_id, attempts LIMIT ${BATCH}`, after);
        for (const r of rows) {
            const ref: StepRef = { runId: String(r.run_id), stepId: String(r.step_id), attempts: Number(r.attempts) || 1 };
            try {
                const i = needsSeal(r.i) ? await sealStepJson(ref, 'input', r.i, db.getOne) : r.i;
                const o = needsSeal(r.o) ? await sealStepJson(ref, 'output', r.o, db.getOne) : r.o;
                const res = await db.run(
                    `UPDATE automation_run_steps SET input_json = $4::json, output_json = $5::json
                      WHERE run_id = $1 AND step_id = $2 AND attempts = $3
                        AND input_json::text IS NOT DISTINCT FROM $6 AND output_json::text IS NOT DISTINCT FROM $7`,
                    [ref.runId, ref.stepId, ref.attempts, i, o, r.i, r.o]);
                if (changed(res)) out.converted += 1;
            } catch (err) {
                tally(out, err);
            }
        }
        if (rows.length < BATCH) return;
        const last = rows[rows.length - 1] as Row;
        after = [String(last.run_id), String(last.step_id), Number(last.attempts)];
    }
}

const hasFixtures = async (db: Db): Promise<boolean> => (await db.getOne(`SELECT to_regclass('automation_test_fixtures') IS NOT NULL AS present`))?.present === true;

async function convertFixtures(db: Db, out: ConversionOut): Promise<void> {
    if (!(await hasFixtures(db))) return;
    let after = '';
    for (;;) {
        const rows = await db.getAll(
            `SELECT id, run_id, step_id, input_json::text AS j FROM automation_test_fixtures
              WHERE ${CLEAR_FIXTURE} AND id > $1 ORDER BY id LIMIT ${BATCH}`, [after]);
        for (const r of rows) {
            try {
                const sealed = await sealFixtureJson(String(r.id), String(r.run_id), String(r.step_id), String(r.j), db.getOne);
                const res = await db.run(
                    `UPDATE automation_test_fixtures SET input_json = $2::json WHERE id = $1 AND input_json::text = $3`,
                    [r.id, sealed, r.j]);
                if (changed(res)) out.converted += 1;
            } catch (err) {
                tally(out, err);
            }
        }
        if (rows.length < BATCH) return;
        after = String((rows[rows.length - 1] as Row).id);
    }
}

async function convertFullOutputs(db: Db, out: ConversionOut): Promise<void> {
    let after: [string, string, number] = ['', '', 0];
    for (;;) {
        const rows = await db.getAll(
            `SELECT run_id, step_id, attempts, output_gz FROM automation_run_full_outputs
              WHERE ${CLEAR_FULL} AND (run_id, step_id, attempts) > ($1, $2, $3)
              ORDER BY run_id, step_id, attempts LIMIT 50`, after);
        for (const r of rows) {
            const ref: StepRef = { runId: String(r.run_id), stepId: String(r.step_id), attempts: Number(r.attempts) || 1 };
            const stored = Buffer.from(r.output_gz as Uint8Array);
            try {
                const sealed = await sealFullOutput(ref, stored, db.getOne);
                const res = await db.run(
                    `UPDATE automation_run_full_outputs SET output_gz = $4
                      WHERE run_id = $1 AND step_id = $2 AND attempts = $3 AND output_gz = $5`,
                    [ref.runId, ref.stepId, ref.attempts, sealed, stored]);
                if (changed(res)) out.converted += 1;
            } catch (err) {
                tally(out, err);
            }
        }
        if (rows.length < 50) return;
        const last = rows[rows.length - 1] as Row;
        after = [String(last.run_id), String(last.step_id), Number(last.attempts)];
    }
}

/** Rows of the run history still in clear. */
export async function remainingRunRows(db: Db = defaultDb()): Promise<number> {
    const steps = await db.getOne(`SELECT COUNT(*)::int AS n FROM automation_run_steps WHERE ${CLEAR_STEP}`);
    const full = await db.getOne(`SELECT COUNT(*)::int AS n FROM automation_run_full_outputs WHERE ${CLEAR_FULL}`);
    const fixtures = (await hasFixtures(db)) ? await db.getOne(`SELECT COUNT(*)::int AS n FROM automation_test_fixtures WHERE ${CLEAR_FIXTURE}`) : null;
    return (Number(steps?.n) || 0) + (Number(full?.n) || 0) + (Number(fixtures?.n) || 0);
}

/** Seal what is left of the run history in clear. */
export async function convertRunHistory(db: Db = defaultDb()): Promise<ConversionOut> {
    const out: ConversionOut = { converted: 0, waiting: 0, failed: 0, remaining: 0 };
    await convertSteps(db, out);
    await convertFullOutputs(db, out);
    await convertFixtures(db, out);
    out.remaining = await remainingRunRows(db);
    return out;
}
