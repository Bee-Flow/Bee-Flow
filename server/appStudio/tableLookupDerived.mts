/**
 * What an AI table lookup (core/dataEngine/tableLookup.mts) needs to know about an app
 * table beyond its fields, read off the data model:
 *
 *   derivedFieldsOf(model, table)   per field the table's derive rules fill: the rule's kind
 *                                   and the field it reads (`from`). Rules that write into a
 *                                   details table (a rule set with `destination.kind: 'details'`)
 *                                   count for that table's fields.
 *   detailsTableOf(model, table)    the table's DETAILS table: a table with its own storage
 *                                   whose one single relation to this table is unique (one
 *                                   details row per row), with that relation's key. Null when
 *                                   there is none, more than one, or the table already has a
 *                                   field named like the prefix the lookup would use.
 *
 * The derive rules are read in every shape the model may hold them in: a list of rules, or
 * rule sets `{ rules, destination }` (one object or a list of them).
 */

import type { DerivedInfo } from '../core/dataEngine/tableLookupShape.mts';

type Obj = Record<string, unknown>;
type Field = Obj & { key?: string; type?: string; unique?: boolean; relation?: { table?: string; many?: boolean } | null };
type Table = Obj & { id?: string; key?: string; name?: string; fields?: Field[]; derive?: unknown; source?: unknown };
type Model = Obj & { tables?: unknown[] };

/** The name the lookup offers a details table's fields under: `details.<field>`. */
export const DETAILS_PREFIX = 'details';

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (model: Model | null | undefined): Table[] => (model && Array.isArray(model.tables) ? model.tables.filter(isObj) as Table[] : []);
const fieldsOf = (t: Table): Field[] => (Array.isArray(t.fields) ? t.fields.filter(isObj) as Field[] : []);
const refersTo = (ref: unknown, t: Table): boolean => typeof ref === 'string' && !!ref && (ref === t.id || ref === t.key);

type RuleSet = { rules: Obj[]; destination: Obj | null };

/** The rule sets of a table's `derive`, whatever shape it is stored in. */
function ruleSets(derive: unknown): RuleSet[] {
    if (Array.isArray(derive)) {
        if (derive.every((r) => isObj(r) && Array.isArray(r.rules))) return derive.flatMap(ruleSets);
        return [{ rules: derive.filter(isObj), destination: null }];
    }
    if (isObj(derive) && Array.isArray(derive.rules)) {
        return [{ rules: derive.rules.filter(isObj), destination: isObj(derive.destination) ? derive.destination : null }];
    }
    return [];
}

/** The field keys one rule fills. */
function targetsOf(rule: Obj): string[] {
    if (rule.kind === 'code') return Array.isArray(rule.targets) ? rule.targets.filter((t): t is string => typeof t === 'string') : [];
    return typeof rule.target === 'string' ? [rule.target] : [];
}

function record(out: Record<string, DerivedInfo>, rule: Obj): void {
    const kind = typeof rule.kind === 'string' ? rule.kind : 'expr';
    const from = typeof rule.from === 'string' && rule.from ? rule.from : null;
    for (const key of targetsOf(rule)) if (!Object.hasOwn(out, key)) out[key] = { kind, from };
}

/**
 * Per field of `table` that derive rules fill, where its value comes from. A rule set
 * with a details destination counts for the details table it names, and its `from`
 * stays a field of the table the rules belong to.
 */
export function derivedFieldsOf(model: Model | null | undefined, table: Table): Record<string, DerivedInfo> {
    const out: Record<string, DerivedInfo> = {};
    for (const set of ruleSets(table.derive)) {
        if (set.destination && set.destination.kind === 'details') continue;
        for (const rule of set.rules) record(out, rule);
    }
    for (const owner of tablesOf(model)) {
        for (const set of ruleSets(owner.derive)) {
            if (!set.destination || set.destination.kind !== 'details' || !refersTo(set.destination.table, table)) continue;
            for (const rule of set.rules) record(out, rule);
        }
    }
    return out;
}

/** The details table of `table` and the key of its link field, or null. */
export function detailsTableOf(model: Model | null | undefined, table: Table): { table: Table; link: string } | null {
    if (fieldsOf(table).some((f) => f.key === DETAILS_PREFIX)) return null;
    const found: Array<{ table: Table; link: string }> = [];
    for (const t of tablesOf(model)) {
        if (t === table || (t.source !== undefined && t.source !== null)) continue;
        const links = fieldsOf(t).filter((f) => f.type === 'relation' && f.relation && f.relation.many !== true && refersTo(f.relation.table, table));
        if (links.length === 1 && links[0].unique === true && typeof links[0].key === 'string') found.push({ table: t, link: links[0].key });
    }
    return found.length === 1 ? found[0] : null;
}
