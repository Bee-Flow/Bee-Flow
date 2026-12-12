/**
 * The proof that a role may read a model table built from app tables (the tables of the app itself,
 * with their own roles, row rules and column rights), so a model table never hands a role more than
 * the app tables under it do. Asked for every role the model table names, when the owner gives it
 * access (modelAccess.mts) and on every save (dataModel/modelTableValidate.mts).
 *
 * For every app table at the root of the recipe (recipeRoots, through other model tables too):
 *   - the role reads none of its rows               refused
 *   - the role reads only its own rows ("own")      only when every row of the model table is a row of
 *                                                   that one table (its creator is carried along): then
 *                                                   the model table is "own" for the role too
 *   - the role has a row rule there                 the rule must read only columns that reach the model
 *                                                   table unchanged (the same column, passed, under the
 *                                                   same name); then the same rule holds there. Two app
 *                                                   tables with a rule each cannot be combined: refused
 *   - a column hidden from the role there           no column of the model table may read it, and no
 *                                                   step may decide its rows by it (a filter, a join key,
 *                                                   a de-duplication, through every model table under
 *                                                   it): which rows exist would tell about it. Refused
 * A raw table at the root adds nothing to prove: it has no rules per viewer, and the owner's own
 * confirmation in the panel is what gives a role its rows. Pure.
 */

import { createRequire } from 'node:module';

import { isLayerTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { planRecipe, recipeRoots } from '../../core/dataEngine/queryCompilerRecipe.mts';

const nodeRequire = createRequire(import.meta.url);
type Access = {
    resolveScope: (t: unknown, role: string, verb: string) => unknown;
    rowFilterForAction: (entry: unknown, verb: string) => unknown;
    validateRowFilter: (entry: unknown, meta?: unknown) => { ok: boolean; errors: string[] };
    canReadField: (t: unknown, role: string, field: string) => boolean;
};
const access = (): Access => nodeRequire('../../core/dataEngine/accessFilter') as Access;

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const nameOf = (t: Obj): string => `"${String(t.name || t.key)}"`;

export type RoleProof = { ok: true; scope: 'all' | 'own'; rule: unknown } | { ok: false; reason: string };

/** The app tables at the root of a model table's recipe. */
export function appInputsOf(model: unknown, table: unknown): Obj[] {
    const ids = recipeRoots(model, table).inputs;
    return tablesOf(model).filter((t) => ids.includes(String(t.id)) && !isLayerTable(t));
}

/** The columns of the model table that pass a column of `input` unchanged, under its own name. */
function passedColumns(model: unknown, table: unknown, input: Obj): Array<{ key: string; type: string }> {
    const roots = recipeRoots(model, table);
    return planRecipe(model, table).output
        .filter((c) => (c.how === 'pass' || c.how === 'group_key') && (roots.reads.get(c.key) ?? []).length === 1 && roots.reads.get(c.key)?.[0].table === input.id && roots.reads.get(c.key)?.[0].field === c.key)
        .map((c) => ({ key: c.key, type: c.type === 'any' ? 'text' : c.type }));
}

/** Why a column of `input` hidden from `role` reaches the model table (a column reads it, or it chooses the rows), or null. */
function hiddenReadOf(roots: ReturnType<typeof recipeRoots>, input: Obj, role: string): string | null {
    const hiddenOf = (refs: ReadonlyArray<{ table: string; field: string }>): string | undefined => refs.find((r) => r.table === input.id && !access().canReadField(input, role, r.field))?.field;
    const shown = hiddenOf([...roots.reads.values()].flat());
    if (shown) return `The model table shows "${shown}" of ${nameOf(input)}, which this role may not read there.`;
    const chosen = hiddenOf(roots.rowReads);
    return chosen ? `The rows of the model table are chosen by "${chosen}" of ${nameOf(input)}, which this role may not read there.` : null;
}

/** What `role` may read of model table `table` (see the header). */
export function roleProof(model: unknown, table: unknown, role: string): RoleProof {
    const inputs = appInputsOf(model, table);
    const roots = recipeRoots(model, table);
    let scope: 'all' | 'own' = 'all';
    let rule: unknown = null;
    for (const input of inputs) {
        const s = access().resolveScope(input, role, 'read');
        if (s === 'none') return { ok: false, reason: `This role reads no rows of ${nameOf(input)}, which the model table is built from.` };
        if (s === 'own') {
            if (!(roots.keepsIds && inputs.length === 1 && roots.inputs.length === 1)) return { ok: false, reason: `This role reads only its own rows of ${nameOf(input)}, and the rows of the model table are not those rows one by one.` };
            scope = 'own';
        }
        const own = access().rowFilterForAction(isObject(input.access) && isObject(input.access.rowFilters) ? input.access.rowFilters[role] : undefined, 'read');
        if (own !== undefined && own !== null && own !== '') {
            if (rule !== null) return { ok: false, reason: 'This role has a row rule on two of the tables the model table is built from; they cannot be combined.' };
            if (!access().validateRowFilter(own, { id: 'proof', key: 'proof', fields: passedColumns(model, table, input) }).ok) {
                return { ok: false, reason: `The row rule of this role on ${nameOf(input)} reads a column that does not reach the model table unchanged.` };
            }
            rule = own;
        }
        const hidden = hiddenReadOf(roots, input, role);
        if (hidden) return { ok: false, reason: hidden };
    }
    return { ok: true, scope, rule };
}

const stable = (v: unknown): string => JSON.stringify(v ?? null);

/** The sentences of a model table's access that its app tables do not prove (the save refuses them). */
export function unprovenAccess(model: unknown, table: Obj, where: string): string[] {
    if (!appInputsOf(model, table).length) return [];
    const a = isObject(table.access) ? table.access : {};
    const roles = isObject(a.roles) ? a.roles : {};
    const rules = isObject(a.rowFilters) ? a.rowFilters : {};
    const out: string[] = [];
    for (const [role, entry] of Object.entries(roles)) {
        const p = roleProof(model, table, role);
        if (!p.ok) { out.push(`${where}: the role "${role}" cannot read it: ${p.reason}`); continue; }
        const read = isObject(entry) ? entry.read : undefined;
        if (p.scope === 'own' && read !== 'own') out.push(`${where}: the role "${role}" reads only its own rows of the table under it, so it reads only its own rows here (read "own")`);
        if (p.rule !== null && stable(rules[role]) !== stable(p.rule)) out.push(`${where}: the role "${role}" keeps the row rule it has on the table under it`);
    }
    return out;
}
