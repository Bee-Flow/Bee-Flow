/**
 * What a model table's recipe brings to the roles that read it, as an input of the access contract
 * (goLive/accessContract.mts registerContractInput), so the check before publication asks for an
 * acknowledgement when it grows. Giving a role access to a model table is a line of the contract
 * itself (the table's class per role); this input adds what that access then carries:
 *
 *   modelReads   per model table that some role reads: the raw tables its recipe reads, and the
 *                personal columns of those (personalKeys.mts personalFieldsOf) that reach one of its
 *                columns. A recipe that newly reads a raw table, or newly brings a personal column
 *                into a column some role reads, is a line.
 *
 * Loaded with the other inputs (goLive/reachInputs.mts). Pure.
 */

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { planRecipe, recipeRoots } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { registerContractInput, type ContractLine } from '../goLive/accessContract.mts';
import { msg, englishOf, type Msg } from '../goLive/say.mts';
import { personalFieldsOf, tableOf, tablesOf } from './personalKeys.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const nameOf = (t: Obj | null): string => `“${String(t?.name || t?.key || '').slice(0, 80)}”`;

/** Whether a role other than the owner reads the table. */
const shared = (t: Obj): boolean => isObject(t.access) && isObject(t.access.roles) && Object.keys(t.access.roles).length > 0;

type Reads = { name: string; reads: Record<string, { raw: string; column?: string }> };

/** What the recipe of model table `t` reads, by `raw:<table id>` and `personal:<table id>.<field>`, with the names a sentence uses. */
export function modelReadsOf(model: unknown, t: Obj): Reads {
    const reads: Reads['reads'] = {};
    const roots = recipeRoots(model, t);
    for (const col of planRecipe(model, t).output) {
        if (col.agg === 'count' || col.agg === 'countDistinct') continue;
        for (const r of roots.reads.get(col.key) ?? []) {
            const raw = nameOf(tableOf(model, r.table));
            if (tableOf(model, r.table)?.layer === 'raw') reads[`raw:${r.table}`] = { raw };
            if (personalFieldsOf(model, tableOf(model, r.table))[r.field]) reads[`personal:${r.table}.${r.field}`] = { raw, column: `“${r.field}”` };
        }
    }
    return { name: nameOf(t), reads };
}

function line(tableId: string, table: string, ref: string, r: { raw: string; column?: string }): ContractLine {
    const words: Msg = r.column === undefined
        ? msg('studio_golive.model_reads_raw', { table, raw: r.raw })
        : msg('studio_golive.model_reads_personal', { table, column: r.column, raw: r.raw });
    return { key: `model_reads:-:${tableId}:${ref}`, code: r.column === undefined ? 'model_reads_raw' : 'model_reads_personal', direction: 'weaker', role: null, subject: `${tableId}.${ref}`, text: englishOf(words), msg: words };
}

registerContractInput({
    name: 'modelReads',
    build: (_def, model) => Object.fromEntries(tablesOf(model).filter((t) => isModelTable(t) && shared(t)).map((t) => [String(t.id), modelReadsOf(model, t)])),
    compare: (before, after) => {
        if (!isObject(before) || !isObject(after)) return [];
        const out: ContractLine[] = [];
        for (const [id, now] of Object.entries(after as Record<string, Reads>)) {
            // A table no role read before: the contract's own line (the role's class) asks about it.
            const was = (before as Record<string, Reads>)[id];
            if (!was) continue;
            for (const [ref, r] of Object.entries(now.reads)) if (!Object.hasOwn(was.reads, ref)) out.push(line(id, now.name, ref, r));
        }
        return out;
    },
});
