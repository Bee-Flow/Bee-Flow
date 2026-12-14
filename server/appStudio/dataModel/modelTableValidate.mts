/**
 * App Studio data model: what a model table must look like (a table with `layer: "model"`,
 * core/dataEngine/dataModel/warehouseWords.mts). Silent for a model without one.
 *
 *   recipe        the steps that fill it (core/dataEngine/queryCompilerRecipe.mts planRecipe): only
 *                 (`recipe.summary: true`: a summary of another model table, with the one recipe shape
 *                 of core/dataEngine/measures/summaryTables.mts)
 *                 the app's own raw tables, every step a kind this version runs, every field a
 *                 column of the recipe with a type that fits
 *   keys          the field sets that identify one of its rows: 1 to 4 lists of 1 to 8 fields; a
 *                 refresh whose rows repeat a key keeps the old table
 *   fields        plain values only (the types of a raw table), no unique, required or default: a
 *                 model table is written by its refresh alone, whole (its `keys` say what is unique).
 *                 `indexed` and `table.indexes` are welcome: a refresh builds them on the next table
 *                 before the swap (shadowSwap.mts). No word search yet, no computed field, lookup or
 *                 rollup. A link (`type: "relation"`) holds the business key of the row it points at:
 *                 modelLinkValidate.mts
 *   access        never wider by itself: `default` is "role" or "none" (the canonicalizer writes
 *                 "role", so only the roles named read it), and the role of public visitors is
 *                 never named. Who may change it: warehouse/modelAccess.mts
 *   no `source`, derive rules or load: its refresh is the only writer
 *
 *   checks, freshness  what a refresh asks of its rows (warehouse/modelChecks.mts)
 *   history, bridge    the history of a table of things, a table in between (modelTimeValidate.mts)
 *   number        on a number field only: `{ scale }`, 0 to 10 fixed decimals (stored that way,
 *                 shown that way in grids and charts)
 *   no cycle      it never reads itself, also not through other model tables
 *   row rules     a role that reads it with a row rule of an app table it reads must be provable
 *                 (warehouse/modelRuleProof.mts)
 */

import { MODEL_FIELD_TYPES, isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { planRecipe, recipeCycle } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { summaryShapeErrors } from '../../core/dataEngine/measures/summaryTables.mts';
import { checksErrors } from '../warehouse/modelChecks.mts';
import { modelLinkErrors } from './modelLinkValidate.mts';
import { modelTimeErrors } from './modelTimeValidate.mts';
import { unprovenAccess } from '../warehouse/modelRuleProof.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

const MODEL_ONLY = ['recipe', 'keys', 'checks', 'freshness', 'history', 'bridge'];
/** The field words a model table refuses, each group with the reason it says. */
const FIELD_REFUSED: ReadonlyArray<{ words: readonly string[]; why: string }> = [
    { words: ['unique', 'required', 'default', 'dynamicDefault', 'validation'], why: 'a model table is written whole by its refresh (its keys say what is unique)' },
    { words: ['computed', 'lookup', 'rollup'], why: 'a model table makes its columns in its recipe: add a calculated column there' },
    { words: ['fulltext'], why: 'word search on a model table is not available yet; an index (indexed) is' },
];
const MAX_KEYS = 4;
const MAX_KEY_FIELDS = 8;

function keysErrors(keys: unknown, fieldKeys: Set<string>, where: string): string[] {
    if (!Array.isArray(keys) || keys.length < 1 || keys.length > MAX_KEYS) return [`${where}.keys must list 1 to ${MAX_KEYS} keys, each a list of fields`];
    const out: string[] = [];
    keys.forEach((k, i) => {
        if (!Array.isArray(k) || k.length < 1 || k.length > MAX_KEY_FIELDS || k.some((f) => typeof f !== 'string' || !fieldKeys.has(f)) || new Set(k).size !== k.length) {
            out.push(`${where}.keys[${i}] must list 1 to ${MAX_KEY_FIELDS} different fields of the table`);
        }
    });
    return out;
}

function fieldErrors(fields: unknown[], where: string): string[] {
    const out: string[] = [];
    fields.forEach((f, i) => {
        if (!isObject(f)) return;
        if (f.number !== undefined && f.number !== null) out.push(...numberErrors(f, `${where}.fields[${i}]`));
        if (typeof f.type === 'string' && f.type !== 'relation' && !MODEL_FIELD_TYPES.includes(f.type)) out.push(`${where}.fields[${i}] has type "${f.type}": a model table holds only ${MODEL_FIELD_TYPES.join(', ')}`);
        for (const { words, why } of FIELD_REFUSED) {
            const refused = words.filter((k) => f[k] !== undefined && f[k] !== null && f[k] !== false);
            if (refused.length) out.push(`${where}.fields[${i}] has ${refused.join(', ')}: ${why}`);
        }
    });
    return out;
}

const MAX_SCALE = 10;

function numberErrors(f: Obj, where: string): string[] {
    if (f.type !== 'number') return [`${where}.number is only for a number field`];
    const n = f.number;
    return isObject(n) && Object.keys(n).every((k) => k === 'scale') && Number.isInteger(n.scale) && (n.scale as number) >= 0 && (n.scale as number) <= MAX_SCALE
        ? [] : [`${where}.number must be { scale }, a whole number of decimals from 0 to ${MAX_SCALE}`];
}

function accessErrors(table: Obj, where: string): string[] {
    const access = isObject(table.access) ? table.access : {};
    const out: string[] = [];
    if (access.default !== 'role' && access.default !== 'none') out.push(`${where} is a model table: its access starts with the owner (access.default "role"), and the owner gives roles access in its panel`);
    if (isObject(access.roles) && Object.hasOwn(access.roles, 'public')) out.push(`${where} is a model table: public visitors never read it`);
    return out;
}

/** What would write a model table besides its refresh, and the words that do not act yet. */
function writerErrors(table: Obj, where: string): string[] {
    const out: string[] = [];
    if (table.source !== undefined && table.source !== null) out.push(`${where} is a model table: its refresh fills it, so it links no source table`);
    if (table.derive !== undefined || table.deriveDetails !== undefined) out.push(`${where} is a model table: its recipe makes its columns, without derive rules`);
    return out;
}

/** The errors of a model table, and of the model-table words on any other table. */
export function modelTableErrors(model: unknown, table: Obj, where: string): string[] {
    if (!isModelTable(table)) {
        const misplaced = MODEL_ONLY.filter((k) => table[k] !== undefined && table[k] !== null);
        const numberOn = (Array.isArray(table.fields) ? table.fields : []).some((f) => isObject(f) && f.number !== undefined && f.number !== null);
        return [
            ...misplaced.map((k) => `${where}.${k} is only for a model table (layer "model")`),
            ...(numberOn ? [`${where}: a field's "number" setting is only for a model table`] : []),
            ...modelLinkErrors(model, table, where),
        ];
    }
    const out = writerErrors(table, where);
    const fields = Array.isArray(table.fields) ? table.fields : [];
    out.push(...fieldErrors(fields, where), ...modelLinkErrors(model, table, where), ...accessErrors(table, where));
    const fieldKeys = new Set(fields.filter(isObject).map((f) => String(f.key)));
    if (table.keys !== undefined) out.push(...keysErrors(table.keys, fieldKeys, where));
    const planned = planRecipe(model, table, where).errors;
    out.push(...planned, ...checksErrors(model, table, where), ...modelTimeErrors(model, table, where));
    if (!planned.length && isObject(table.recipe) && table.recipe.summary === true) out.push(...summaryShapeErrors(model, table, where));
    const cycle = recipeCycle(model, table);
    if (cycle) out.push(`${where}: a model table cannot read itself, also not through other model tables: ${cycle.join(' → ')}`);
    else if (!planned.length) out.push(...unprovenAccess(model, table, where));
    return out;
}
