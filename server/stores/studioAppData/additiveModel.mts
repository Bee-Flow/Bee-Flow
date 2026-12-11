/**
 * The additive form of a data model change (design 2, App row): what a Solution stage takes, and
 * what saveDataModel (./dataModel.js) checks a stage's save against.
 */

import { createRequire } from 'node:module';
import { isAdditiveStatement, changedRuleStatements } from './additiveStatements.mts';

const nodeRequire = createRequire(import.meta.url);

type Field = { id?: string; [key: string]: unknown };
type Table = { id?: string; key?: string; fields?: Field[]; [key: string]: unknown };
export type AdditiveDataModel = { tables?: Table[]; [key: string]: unknown };
type Planned = Parameters<typeof changedRuleStatements>[0] & { newTableForeignKeys: Set<string> };
type Contract = {
    validateDataModel: (model: unknown) => { errors: string[] };
    planMigration: (current: unknown, next: unknown) => Planned;
};

// The data-model contract sits in the server's import cycle: the store's barrel hands it in (./cycleDeps.js).
const contract = (): Contract => (nodeRequire('./cycleDeps.js') as { deps: { dataModel: Contract } }).deps.dataModel;

/** `model` plus every table and field of `current` it leaves out (matched by stable id). */
export function retainRemoved(current: AdditiveDataModel | null | undefined, model: AdditiveDataModel | null | undefined): AdditiveDataModel {
    const cur = Array.isArray(current && current.tables) ? (current as { tables: Table[] }).tables : [];
    const next = Array.isArray(model && model.tables) ? (model as { tables: Table[] }).tables : [];
    const nextById = new Map(next.filter((t) => t && t.id).map((t) => [t.id, t]));
    const tables = next.map((t) => {
        const old = cur.find((o) => o && o.id === t.id);
        if (!old || !Array.isArray(old.fields)) return t;
        const fields = Array.isArray(t.fields) ? t.fields : [];
        const ids = new Set(fields.map((f) => f && f.id));
        const kept = old.fields.filter((f) => f && f.id && !ids.has(f.id));
        return kept.length ? { ...t, fields: [...fields, ...kept] } : t;
    });
    for (const old of cur) if (old && old.id && !nextById.has(old.id)) tables.push(old);
    return { ...(model || {}), tables };
}

/**
 * The additive form of `model` against `current`: every table and field of `current` that `model`
 * leaves out is RETAINED, so no DROP is planned, and the plan from `current` to that model may hold
 * only new tables (CREATE TABLE with its own indexes), nullable ADD COLUMNs and non-unique indexes.
 * Anything else (a rename, a DROP, a unique index on an existing table, a NOT NULL column) is
 * listed in `refused`.
 *
 * A stored computed field whose rule changes is refused too: on Postgres its statements read like
 * those of a new one, so the plan's report decides (additiveStatements.mts changedRuleStatements).
 *
 * Pure. `invalid` is the validator's errors when the merged model is not a valid model (a new
 * field reusing a retained field's key).
 */
export function additiveModel(current: AdditiveDataModel, model: AdditiveDataModel): { model: AdditiveDataModel; plan: string[]; refused: string[]; invalid: string[] | null } {
    const merged = retainRemoved(current, model);
    const { errors } = contract().validateDataModel(merged);
    if (errors.length) return { model: merged, plan: [], refused: [], invalid: errors };
    const planned = contract().planMigration(current, merged);
    const { statements: plan, newTableForeignKeys } = planned;
    const refused = plan.filter((stmt) => !newTableForeignKeys.has(stmt) && !isAdditiveStatement(stmt));
    for (const stmt of changedRuleStatements(planned)) if (!refused.includes(stmt)) refused.push(stmt);
    return { model: merged, plan, refused, invalid: null };
}
