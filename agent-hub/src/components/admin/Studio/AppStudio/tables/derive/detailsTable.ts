/**
 * "A separate details table": the split wizard's second destination. The fields the wizard made
 * move from the table into a new table that holds one row per row of it, linked back by a single
 * relation that is unique (one details row per row) and goes with its row (`onDelete: 'cascade'`).
 * That shape alone makes it a details table to the server (appStudio/derive/deriveDetails.mts).
 *
 * The rules that fill the moved fields become one rule set of the table,
 * `deriveDetails: [{ id, destination: { kind: 'details', table, link }, rules }]`: the server
 * runs them on every row and writes the details row by an upsert on the link. A rule for a field
 * the table already had stays on the table; one that reads a moved field cannot (the table's own
 * rules run first and see only the table's fields).
 */
import type { TranslateFn } from '@/hooks/useTranslation';

import { newFieldId, slugifyKey } from '../TableDesigner';
import { newTableId, uniqueTableKey } from '../tablesManagerModel';
import { ruleTargets, tr } from './deriveModel';
import type { DeriveRule } from './deriveModel';
import type { ModelField, ModelTable } from '../tablesManagerModel';

/** From this many fields made at once the wizard offers a details table. */
export const DETAILS_OFFER_FIELDS = 8;

export function offersDetails(newFields: number): boolean {
    return newFields >= DETAILS_OFFER_FIELDS;
}

/** One rule set of `table.deriveDetails`. */
export interface DetailsSet {
    id: string;
    destination: { kind: 'details'; table: string; link: string };
    rules: DeriveRule[];
}

export interface DetailsPlan {
    /** The table being split. */
    tableId: string;
    /** Name of the details table. */
    name: string;
    /** The table as it was before the wizard: fields it had stay where they are. */
    before: ModelTable | undefined;
    /** The wizard's rules. */
    rules: DeriveRule[];
}

export interface DetailsResult {
    tables: ModelTable[];
    /** The new table's rule set (on the table being split). */
    set?: DetailsSet;
    /** Rules for fields the table had: they stay rules of the table. */
    stay: DeriveRule[];
    error?: string;
}

function randId(n: number): string {
    let s = '';
    // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- a local id for a rule set in the draft model, not a secret or a token
    while (s.length < n) s += Math.floor(Math.random() * 36).toString(36);
    return s.slice(0, n);
}

/** The fields a rule reads: its source and the field of its condition. */
const readsOf = (rule: DeriveRule): string[] => [rule.from, rule.when?.field].filter((k): k is string => !!k);

/** The link field of the details table: a unique single relation to the table that goes with its row. */
function linkFieldFor(holder: ModelTable): ModelField {
    return {
        id: newFieldId(), key: slugifyKey(holder.name || holder.key), name: holder.name || holder.key, type: 'relation',
        required: true, unique: true, relation: { table: holder.id, onDelete: 'cascade' },
    };
}

/** The fields the wizard made and the rules that fill them, moved into a new details table. */
export function buildDetailsTable(tables: ModelTable[], plan: DetailsPlan, t?: TranslateFn): DetailsResult {
    const holder = tables.find((tb) => tb.id === plan.tableId);
    const name = plan.name.trim();
    if (!holder) return { tables, stay: [], error: tr(t, 'studio_apps_tables.relations.table_gone', 'That table is gone — reopen the designer.') };
    if (!name) return { tables, stay: [], error: tr(t, 'studio_derive.need_table_name', 'Give the new table a name.') };
    const hadIds = new Set((plan.before?.fields || []).map((f) => f.id));
    const made = (holder.fields || []).filter((f) => !hadIds.has(f.id));
    const movedKeys = new Set(made.map((f) => f.key as string));
    const moves = (rule: DeriveRule) => ruleTargets(rule).length > 0 && ruleTargets(rule).every((k) => movedKeys.has(k));
    const set = plan.rules.filter(moves);
    const stay = plan.rules.filter((r) => !moves(r));
    if (!set.length) return { tables, stay: [], error: tr(t, 'studio_derive.details_nothing', 'None of the new fields is filled by a rule, so there is nothing to put in a details table.') };
    const nameOf = (key: string) => (holder.fields || []).find((f) => f.key === key)?.name || key;
    for (const rule of stay) {
        const read = readsOf(rule).find((k) => movedKeys.has(k));
        if (read) {
            return {
                tables, stay: [],
                error: tr(t, 'studio_derive.details_reads_moved', '{field} reads {read}, which moves to the details table. Keep the fields on this table, or let the rule read another field.', {
                    field: ruleTargets(rule).map(nameOf).join(', '), read: nameOf(read),
                }),
            };
        }
    }
    const link = linkFieldFor(holder);
    const details: ModelTable = { id: newTableId(), key: uniqueTableKey(name, tables), name, fields: [link, ...made] };
    const next = tables.map((tb) => (tb.id === holder.id ? { ...tb, fields: (tb.fields || []).filter((f) => hadIds.has(f.id)) } : tb));
    return {
        tables: [...next, details], stay,
        set: { id: `ds_${randId(8)}`, destination: { kind: 'details', table: details.id, link: link.id as string }, rules: set },
    };
}

/** The table's details sets as stored (an absent or broken value reads as none). */
export function detailsSetsOf(table: ModelTable | null | undefined): DetailsSet[] {
    const list = table?.deriveDetails;
    return Array.isArray(list)
        ? list.filter((s): s is DetailsSet => !!s && typeof s === 'object' && Array.isArray((s as DetailsSet).rules) && !!(s as DetailsSet).destination)
        : [];
}
