/**
 * What Cowork keeps of the work it did for a person is sealed under that person's key (`ud`, security/scopeSeal.mts):
 * an item's instructions and how its last run ended (cowork_schedules.prompt / last_result), and per run its answer,
 * the review it asked for, what it did and the context a follow-up continues from (cowork_runs.result, review_reason /
 * review_question / review_summary, activity_json, run_context_json). The same for the older ai_tasks rows (prompt,
 * last_result). A Cowork item belongs to one person and has no project, so its scope is always theirs: the scope the
 * automations gate asks about before a run starts (core/cowork/coworkRunner.js, security/automationsGate.mts).
 *
 *   column value   the envelope "e2.ud:<user>:<n>.<iv>.<ct>" (text)
 *   bound to       [row id, column]: a value moved to another row or column does not open
 *
 * Rows from before stay readable as they are until the conversion (./coworkSealConversion.mts) reaches them. A value
 * that does not open on a list (its key cannot be had now) reads as empty there; the detail read throws.
 * review_resolution is a status code ('approved', 'dismissed'), not content, and stays in clear for the SQL that
 * filters on it.
 */

import { createRequire } from 'node:module';
import { isSealed, openForScope, sealForScope, type ScopeTarget } from '../../security/scopeSeal.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type GetOne = (sql: string, params?: unknown[]) => Promise<Row | null>;

export const ITEM_PURPOSE = 'cowork.item';
export const RUN_PURPOSE = 'cowork.run';
export const TASK_PURPOSE = 'ai_task';
export const ITEM_COLUMNS = ['prompt', 'last_result'] as const;
export const RUN_COLUMNS = ['result', 'review_reason', 'review_question', 'review_summary', 'activity_json', 'run_context_json'] as const;
export const TASK_COLUMNS = ['prompt', 'last_result'] as const;

export type Kind = 'item' | 'run' | 'task';
const PURPOSE: Record<Kind, string> = { item: ITEM_PURPOSE, run: RUN_PURPOSE, task: TASK_PURPOSE };
const COLUMNS: Record<Kind, readonly string[]> = { item: ITEM_COLUMNS, run: RUN_COLUMNS, task: TASK_COLUMNS };
const OWNER_SQL: Record<Kind, string> = {
    item: 'SELECT user_id FROM cowork_schedules WHERE id = $1',
    run: 'SELECT user_id FROM cowork_runs WHERE id = $1',
    task: 'SELECT user_id FROM ai_tasks WHERE id = $1',
};

const defaultGetOne = (): GetOne => (nodeRequire('../../db.js') as { getOne: GetOne }).getOne;
const warn = (msg: string): void => (nodeRequire('../../telemetry/log.js') as { warn: (m: string) => void }).warn(msg);

/** The scope a person's Cowork content is sealed under. */
export const ownerScope = (userId: string): ScopeTarget => ({ type: 'ud', id: String(userId) });

let clearForTests = false;

/**
 * Tests of other behaviour, on a database without people or scope keys, keep these columns in clear (reads take both
 * forms). Never called outside tests; stores/cowork/coworkSeal.pg.test.js runs the real seal.
 */
export function __keepCoworkInClearForTests(on = true): void {
    clearForTests = on;
}

/** A column value sealed for its row; null and undefined stay as they are, anything else is sealed as its text. */
export async function sealColumn(kind: Kind, id: string, userId: string, column: string, value: unknown): Promise<string | null | undefined> {
    if (value === null || value === undefined) return value;
    const text = typeof value === 'string' ? value : String(value);
    if (clearForTests) return text;
    return sealForScope(ownerScope(userId), { purpose: PURPOSE[kind], bindings: [String(id), column], plaintext: text });
}

/** The owner of a row, for a writer that knows only its id. Null for a row that is not there. */
export async function ownerOf(kind: Kind, id: string, getOne: GetOne = defaultGetOne()): Promise<string | null> {
    const row = await getOne(OWNER_SQL[kind], [id]);
    return row?.user_id ? String(row.user_id) : null;
}

/** A column value sealed for a row its writer knows by id only; null when the row is not there (nothing is written). */
export async function sealForRow(kind: Kind, id: string, column: string, value: unknown, getOne?: GetOne): Promise<string | null | undefined> {
    const owner = await ownerOf(kind, id, getOne);
    return owner ? sealColumn(kind, id, owner, column, value) : null;
}

/** An update of an item or task with its new instructions sealed; the other fields as they are. */
export async function sealPromptUpdate<U extends { prompt?: unknown }>(kind: 'item' | 'task', id: string, updates: U): Promise<U> {
    if (updates.prompt === undefined) return updates;
    return { ...updates, prompt: await sealForRow(kind, id, 'prompt', updates.prompt) };
}

/** Open one column value of a row; a value in clear is returned as it is. */
export async function openColumn(kind: Kind, id: string, column: string, value: unknown): Promise<unknown> {
    if (!isSealed(value)) return value;
    return openForScope(value as string, { purpose: PURPOSE[kind], bindings: [String(id), column] });
}

/**
 * A row with its sealed columns opened (the columns it has; `id` names the row, or `idColumn`). `lenient`: a column
 * that does not open reads as null and is logged, so one row cannot take a list down.
 */
export async function openRow<R extends Row | null | undefined>(kind: Kind, row: R, { lenient = false, idColumn = 'id' }: { lenient?: boolean; idColumn?: string } = {}): Promise<R> {
    if (!row) return row;
    const out: Row = { ...row };
    const id = String(row[idColumn]);
    for (const column of COLUMNS[kind]) {
        if (!(column in out) || !isSealed(out[column])) continue;
        try {
            out[column] = await openColumn(kind, id, column, out[column]);
        } catch (err) {
            if (!lenient) throw err;
            warn(`[CoworkSeal] ${kind} ${id} ${column} did not open: ${(err as Error).message}`);
            out[column] = null;
        }
    }
    return out as R;
}

/** Rows of a list, each opened leniently. */
export async function openRows<R extends Row>(kind: Kind, rows: R[] | null | undefined, opts: { idColumn?: string } = {}): Promise<R[]> {
    const out: R[] = [];
    for (const row of rows || []) out.push(await openRow(kind, row, { ...opts, lenient: true }));
    return out;
}
