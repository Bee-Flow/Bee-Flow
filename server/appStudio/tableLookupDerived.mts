/**
 * What an AI table lookup (core/dataEngine/tableLookup.mts) needs to know about an app
 * table beyond its fields, read off the data model:
 *
 *   derivedFieldsOf(model, table)   per column the table's derive rules fill: the rule's kind
 *                                   and the field it reads (`from`). The fields its details rule
 *                                   sets fill count as its `details.<field>` columns.
 *   detailsTableOf(model, table)    the table's DETAILS table: the one its details rule sets
 *                                   write, or (a table without sets) a table with its own
 *                                   storage with a unique single relation to this table (one
 *                                   details row per row), with that relation's key. Null when
 *                                   there is none, more than one, or the table already has a
 *                                   field named like the prefix the lookup would use.
 *
 * The derive rules are read as the model keeps them (appStudio/derive/deriveShape.mts):
 * `table.derive`, a list of rules for the table's own fields, and `table.deriveDetails`, rule
 * sets `{ id, destination: { kind: 'details', table, link }, rules }` whose targets are fields
 * of a details table (`table` its id, `link` the id of its relation field back).
 */

import type { DerivedInfo } from '../core/dataEngine/tableLookupShape.mts';

type Obj = Record<string, unknown>;
type Field = Obj & { id?: string; key?: string; type?: string; unique?: boolean; relation?: { table?: string; many?: boolean } | null };
type Table = Obj & { id?: string; key?: string; name?: string; fields?: Field[]; derive?: unknown; deriveDetails?: unknown; source?: unknown };
type Model = Obj & { tables?: unknown[] };

/** The name the lookup offers a details table's fields under: `details.<field>`. */
export const DETAILS_PREFIX = 'details';

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (model: Model | null | undefined): Table[] => (model && Array.isArray(model.tables) ? model.tables.filter(isObj) as Table[] : []);
const fieldsOf = (t: Table): Field[] => (Array.isArray(t.fields) ? t.fields.filter(isObj) as Field[] : []);
const refersTo = (ref: unknown, t: Table): boolean => typeof ref === 'string' && !!ref && (ref === t.id || ref === t.key);

/** A rule set that fills fields of a details table: that table and its link field (by id, or key). */
type DetailsSet = { table: string; link: string; rules: Obj[] };

/** The rules of `table.derive` (the fields of the table itself). */
const ownRules = (table: Table): Obj[] => (Array.isArray(table.derive) ? table.derive.filter(isObj) : []);

/** The rule sets of `table.deriveDetails`. */
function detailsSets(table: Table): DetailsSet[] {
    const list = Array.isArray(table.deriveDetails) ? table.deriveDetails.filter(isObj) : [];
    return list.flatMap((s) => {
        const dest = isObj(s.destination) ? s.destination : null;
        if (!dest || dest.kind !== 'details' || typeof dest.table !== 'string' || !Array.isArray(s.rules)) return [];
        return [{ table: dest.table, link: typeof dest.link === 'string' ? dest.link : '', rules: s.rules.filter(isObj) }];
    });
}

/** The field keys one rule fills. */
function targetsOf(rule: Obj): string[] {
    if (rule.kind === 'code') return Array.isArray(rule.targets) ? rule.targets.filter((t): t is string => typeof t === 'string') : [];
    return typeof rule.target === 'string' ? [rule.target] : [];
}

/** Records the columns `rule` fills (`prefix.` + key); `from` only when it is a column of the table read. */
function record(out: Record<string, DerivedInfo>, rule: Obj, opts: { prefix?: string; keepFrom: boolean }): void {
    const kind = typeof rule.kind === 'string' ? rule.kind : 'expr';
    const from = opts.keepFrom && typeof rule.from === 'string' && rule.from ? rule.from : null;
    for (const key of targetsOf(rule)) {
        const name = opts.prefix ? `${opts.prefix}.${key}` : key;
        if (!Object.hasOwn(out, name)) out[name] = { kind, from };
    }
}

/** Whether a set's link (a field id or key) names the field `linkKey` of `details`. */
function sameLink(details: Table, linkKey: string, setLink: string): boolean {
    const field = fieldsOf(details).find((f) => f.key === linkKey);
    return !!field && (setLink === field.key || setLink === field.id);
}

/**
 * Per column of `table` that derive rules fill, where its value comes from:
 *   - its own fields (`table.derive`);
 *   - the fields of its details table its details rule sets fill (`table.deriveDetails`), as
 *     `details.<field>`, with `from` the field of `table` they read (a word search adds it);
 *   - read as a details table itself: the fields a parent's details rule sets fill, without a
 *     `from` (the field read is the parent's, not a column here).
 */
export function derivedFieldsOf(model: Model | null | undefined, table: Table): Record<string, DerivedInfo> {
    const out: Record<string, DerivedInfo> = {};
    for (const rule of ownRules(table)) record(out, rule, { keepFrom: true });
    const details = detailsTableOf(model, table);
    if (details) {
        for (const set of detailsSets(table)) {
            if (!refersTo(set.table, details.table) || !sameLink(details.table, details.link, set.link)) continue;
            for (const rule of set.rules) record(out, rule, { prefix: DETAILS_PREFIX, keepFrom: true });
        }
    }
    for (const owner of tablesOf(model)) {
        if (owner === table) continue;
        for (const set of detailsSets(owner)) {
            if (!refersTo(set.table, table)) continue;
            for (const rule of set.rules) record(out, rule, { keepFrom: false });
        }
    }
    return out;
}

/** A unique single relation back to `table`: one row of its table per row of `table` (deriveDetails.isDetailsLink). */
const isDetailsLink = (f: Field, table: Table): boolean => f.type === 'relation' && !!f.relation && f.relation.many !== true
    && refersTo(f.relation.table, table) && f.unique === true && typeof f.key === 'string';
const ownStorage = (t: Table): boolean => t.source === undefined || t.source === null;

/** The details tables the rule sets of `table` write, each with the key of the link the set names. */
function setTargets(model: Model | null | undefined, table: Table): Array<{ table: Table; link: string }> {
    const out = new Map<Table, string>();
    for (const set of detailsSets(table)) {
        const t = tablesOf(model).find((x) => x !== table && refersTo(set.table, x));
        if (!t || !ownStorage(t)) continue;
        const link = fieldsOf(t).find((f) => (f.id === set.link || f.key === set.link) && isDetailsLink(f, table));
        if (link && !out.has(t)) out.set(t, link.key as string);
    }
    return [...out].map(([t, link]) => ({ table: t, link }));
}

/**
 * The details table of `table` and the key of its link field, or null. The table its details
 * rule sets write comes first; only a table without sets is matched by shape (a table with a
 * unique single relation back). More than one candidate: none (one `details` prefix).
 */
export function detailsTableOf(model: Model | null | undefined, table: Table): { table: Table; link: string } | null {
    if (fieldsOf(table).some((f) => f.key === DETAILS_PREFIX)) return null;
    const bySets = setTargets(model, table);
    if (bySets.length) return bySets.length === 1 ? bySets[0] : null;
    const found: Array<{ table: Table; link: string }> = [];
    for (const t of tablesOf(model)) {
        if (t === table || !ownStorage(t)) continue;
        const link = fieldsOf(t).find((f) => isDetailsLink(f, table));
        if (link) found.push({ table: t, link: link.key as string });
    }
    return found.length === 1 ? found[0] : null;
}
