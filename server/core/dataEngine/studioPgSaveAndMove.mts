/**
 * Save and move: the data model save of an app that is still on SQLite on a Postgres server.
 *
 * Such an app is one whose move at start failed (studioPgMoveProblems.mts says per field why).
 * Its owner changes the fields and saves; this save does not change the SQLite file, it moves the
 * app WITH the new model, in one Postgres transaction (studioPgMigration.mts migrateStudioApp):
 * the tables are created from the new model, the rows are copied from the SQLite file by key, the
 * model row moves one version on, the engine flips and the recorded failure is cleared. When
 * Postgres still refuses a field, nothing changes and the answer names the fields again.
 *
 * What the move cannot carry is refused before anything runs (unmovableChanges): the copy goes by
 * table and field key, so a renamed key would arrive empty; a field whose type changes would
 * lose the values that do not fit the new type without asking (a stored computed field carries
 * only as the plain field of its result type); and a relation that turns between single and many
 * would leave its links behind. Those changes are made after the move, by the ordinary save,
 * which converts and asks.
 */

import { migrateStudioApp } from './studioPgMigration.mts';
import type { MigrationIo, MigrationResult } from './studioPgMigration.mts';
import { physicalTables, plainFieldOf } from './studioPgMigrationSchema.mts';
import type { DataModel, ModelField, ModelTable, Queryable } from './studioPgMigrationSchema.mts';
import { problemsOf } from './studioPgMoveProblems.mts';
import type { MoveProblem } from './studioPgMoveProblems.mts';
import { prepareRuleSave } from '../../stores/lib/businessRules/lifecycle.mts';
import { ruleRefusal } from '../../stores/lib/businessRules/state.mts';
import { hasOwnColumn } from './dataModel/computedDeps.mts';

export type UnmovableChange = {
    kind: 'table_key' | 'field_key' | 'field_type' | 'field_key_reused' | 'table_key_reused';
    /** The table's key before the change. */
    table: string;
    /** The field's key before the change; null for a table. */
    field: string | null;
    from: string;
    to: string;
};

export type SaveAndMoveInput = {
    appId: string; ownerId: string; model: DataModel; expectedVersion?: number | null;
    /** Do the whole move and roll it back: what the save would answer, nothing written. */
    dryRun?: boolean;
};

export type SaveAndMoveIo = MigrationIo & {
    /**
     * Is this app's data model managed by a Solution stage (only a deploy changes it)? Asked on
     * the transaction's client. A managed app is left to the ordinary save.
     */
    managed?(client: Queryable, appId: string): Promise<boolean>;
};

export type SaveAndMoveResult =
    | { ok: true; version: number; result: MigrationResult }
    | { ok: false; alreadyMoved: true }
    | { ok: false; managed: true }
    | { ok: false; notFound: true }
    | { ok: false; conflict: true; currentVersion: number; model: DataModel }
    | { ok: false; unmovable: UnmovableChange[] }
    | { ok: false; problems: MoveProblem[]; message: string };

const fieldsOf = (t: ModelTable): ModelField[] => (Array.isArray(t.fields) ? t.fields.filter((f) => f && typeof f.id === 'string') : []);
const isComputed = (f: ModelField): boolean => f.type === 'computed';
const typeOf = (f: ModelField): string => String(f.type || 'text');
const isManyRelation = (f: ModelField): boolean => f.type === 'relation' && !!f.relation && f.relation.many === true;

/** A field's type in the words of a refusal: a relation says whether it is single or many. */
function typeLabel(f: ModelField): string {
    if (isComputed(f)) return `computed ${String((f.computed && f.computed.type) || 'text')}`;
    if (f.type === 'relation') return isManyRelation(f) ? 'many relation' : 'single relation';
    if (f.type === 'number' && f.subtype === 'integer') return 'whole number';
    return typeOf(f);
}

/**
 * Does the plain field `now` take the values of the stored computed field `old` as they are?
 * Only the plain field of its result type does (plainFieldOf); a whole number result also fits
 * a decimal number field. Any other type would empty the values that do not fit.
 */
function fitsResultType(old: ModelField, now: ModelField): boolean {
    const plain = plainFieldOf(old);
    if (typeOf(now) !== typeOf(plain)) return false;
    return now.subtype !== 'integer' || plain.subtype === 'integer';
}

/**
 * Does the copy lose the values of a field whose id stays? Its type changes for a column with
 * values (a plain field, or a stored computed field that becomes plain other than as its result
 * type), or it turns into or out of a many relation (a relation between single and many: its
 * links live in a column on one side and in a junction on the other, and the copy reads each
 * side only where the SQLite file keeps it). A field that becomes computed takes its values from
 * the expression; a lookup or rollup holds none.
 */
function losesValues(old: ModelField, now: ModelField): boolean {
    if (isComputed(now)) return false;
    if (isComputed(old)) return hasOwnColumn(old) && !fitsResultType(old, now);
    if (isManyRelation(old) !== isManyRelation(now)) return true;
    if (old.type === 'number' && now.type === 'number') return old.subtype !== 'integer' && now.subtype === 'integer';
    return hasOwnColumn(old) && hasOwnColumn(now) && typeOf(old) !== typeOf(now);
}

/** The changes of one table the move cannot carry. */
function tableChanges(before: ModelTable, after: ModelTable): UnmovableChange[] {
    const out: UnmovableChange[] = [];
    if (before.key !== after.key) out.push({ kind: 'table_key', table: before.key, field: null, from: before.key, to: after.key });
    const next = new Map(fieldsOf(after).map((f) => [f.id, f]));
    for (const old of fieldsOf(before)) {
        const now = next.get(old.id);
        if (!now) continue;
        // Only a column with values in the SQLite file is copied by key; a renamed field without one has nothing to lose.
        if (hasOwnColumn(old) && hasOwnColumn(now) && old.key !== now.key) {
            out.push({ kind: 'field_key', table: before.key, field: old.key, from: old.key, to: now.key });
        } else if (losesValues(old, now)) {
            out.push({ kind: 'field_type', table: before.key, field: old.key, from: typeLabel(old), to: typeLabel(now) });
        }
    }
    // A new field under the key of a removed one would be handed that one's values by the copy.
    const oldByKey = new Map(fieldsOf(before).filter(hasOwnColumn).map((f) => [f.key, f]));
    for (const f of fieldsOf(after)) {
        const prev = hasOwnColumn(f) ? oldByKey.get(f.key) : undefined;
        if (prev && prev.id !== f.id) out.push({ kind: 'field_key_reused', table: before.key, field: f.key, from: typeLabel(prev), to: typeLabel(f) });
    }
    return out;
}

/**
 * What a save from `current` to `next` changes that the move cannot carry: a renamed table or
 * field key (the copy goes by key), a new field or table under the key of a removed one (it
 * would get the removed one's values), a changed type of a field with a column (values that do not
 * fit would be emptied without asking) and a relation that turns between single and many (the
 * copy would leave its links behind). A stored computed field that becomes the plain field of
 * its result type, or a plain field that becomes computed, carries.
 */
export function unmovableChanges(current: DataModel, next: DataModel): UnmovableChange[] {
    const after = new Map(physicalTables(next).map((t) => [t.id, t]));
    const out: UnmovableChange[] = [];
    for (const before of physicalTables(current)) {
        const now = after.get(before.id);
        if (now) out.push(...tableChanges(before, now));
    }
    // A new table under the key of a removed one would be handed all of that one's rows.
    const oldByKey = new Map(physicalTables(current).map((t) => [t.key, t]));
    for (const t of physicalTables(next)) {
        const prev = oldByKey.get(t.key);
        if (prev && prev.id !== t.id) out.push({ kind: 'table_key_reused', table: t.key, field: null, from: prev.id, to: t.id });
    }
    return out;
}

/** A save that stops before the move: its answer rides on the error out of the transaction. */
class SaveStop extends Error {
    readonly answer: SaveAndMoveResult;

    constructor(answer: SaveAndMoveResult) {
        super('save and move stopped');
        this.answer = answer;
    }
}

type Current = { model: DataModel; version: number; exists: boolean };

const parseModel = (v: unknown): DataModel => {
    const o = typeof v === 'string' ? JSON.parse(v) : v;
    return o && typeof o === 'object' && !Array.isArray(o) ? o as DataModel : { tables: [] };
};

/** The stored model, locked against another save until this one commits; the checks of the ordinary save. */
async function loadForSave(io: SaveAndMoveIo, client: Queryable, input: SaveAndMoveInput, ownerId: string): Promise<Current> {
    const res = await client.query('SELECT owner_user_id, model, model_version FROM studio_app_data_meta WHERE app_id = $1 FOR UPDATE', [input.appId]);
    const row = res.rows[0];
    if (row && row.owner_user_id !== ownerId) throw new SaveStop({ ok: false, notFound: true });
    const current: Current = row
        ? { model: parseModel(row.model), version: parseInt(String(row.model_version), 10) || 0, exists: true }
        : { model: { tables: [] }, version: 0, exists: false };
    if (io.managed && await io.managed(client, input.appId)) throw new SaveStop({ ok: false, managed: true });
    if (input.expectedVersion != null && current.version !== input.expectedVersion) {
        throw new SaveStop({ ok: false, conflict: true, currentVersion: current.version, model: current.model });
    }
    const prepared = prepareRuleSave(current.model, input.model, { ownerId, currentVersion: current.version, expectedVersion: input.expectedVersion });
    if ('error' in prepared) throw ruleRefusal(prepared.error);
    const unmovable = unmovableChanges(current.model, input.model);
    if (unmovable.length) throw new SaveStop({ ok: false, unmovable });
    return current;
}

/** The new model one version on, in the transaction of the move. */
async function storeModel(client: Queryable, input: SaveAndMoveInput, ownerId: string, current: Current, version: number): Promise<void> {
    const payload = JSON.stringify(input.model);
    if (current.exists) {
        await client.query(
            'UPDATE studio_app_data_meta SET model = $1::jsonb, model_version = $2, updated_at = NOW() WHERE app_id = $3 AND owner_user_id = $4',
            [payload, version, input.appId, ownerId],
        );
    } else {
        await client.query('INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1, $2, $3::jsonb, $4)',
            [input.appId, ownerId, payload, version]);
    }
    await client.query('UPDATE studio_apps SET data_model_version = $1, updated_at = NOW() WHERE id = $2', [version, input.appId]);
}

/**
 * Save `input.model` as the app's data model by moving the app to Postgres with it. The caller
 * has checked that the app is the owner's, that the model is valid, that this server runs on
 * Postgres and that no move pass is running.
 */
export async function saveAndMove(io: SaveAndMoveIo, input: SaveAndMoveInput): Promise<SaveAndMoveResult> {
    let current: Current | null = null;
    let version = 0;
    const loadModel: MigrationIo['loadModel'] = async (_appId, ownerId, client) => {
        current = await loadForSave(io, client, input, ownerId);
        version = current.version + 1;
        return { ...input.model, modelVersion: version };
    };
    try {
        const result = await migrateStudioApp({ ...io, loadModel }, { id: input.appId, user_id: input.ownerId }, {
            dryRun: input.dryRun === true,
            afterMove: async (client) => {
                if (current) await storeModel(client, input, input.ownerId, current, version);
            },
        });
        if (result.status === 'skipped') return { ok: false, alreadyMoved: true };
        return { ok: true, version, result };
    } catch (e) {
        if (e instanceof SaveStop) return e.answer;
        const problems = problemsOf(e);
        if (problems.length) return { ok: false, problems, message: e instanceof Error ? e.message : String(e) };
        throw e;
    }
}
