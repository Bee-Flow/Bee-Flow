/**
 * Where a derived field gets its value: for one table, every field its rule sets fill (the fields
 * of the table itself, `derive`, and those of its details tables, `deriveDetails`), with the rule
 * that fills it, the kind of that rule and the fields of the table it reads.
 *
 *   derivedFieldsOf(model, table) → [{ table, field, setId, destination, kind, from, reads, rules }]
 *
 * For the AI table lookup and the screens that explain a field (it renders the sentence). Pure:
 * no I/O. A field that several rules fill (a fallback rule after the first) names the first as
 * `kind` and `from` and lists them all under `rules`.
 */

import { ruleReads } from './deriveCompile.mts';
import { detailsTargetOf, workTableOf } from './deriveDetails.mts';
import { ruleSetsOf, type DeriveDestination, type DeriveKind, type DeriveRule, type DeriveTable } from './deriveShape.mts';

type Model = { tables?: unknown[] };

/** One rule that fills a field. */
export type FieldRule = { id: string; kind: DeriveKind; from: string | null };

export type DerivedField = {
    /** The id of the table the field is in: this table, or one of its details tables. */
    table: string;
    /** The key of the field. */
    field: string;
    /** The rule set: 'fields', or the id of a details set. */
    setId: string;
    destination: DeriveDestination;
    /** The kind of the (first) rule that fills it. */
    kind: DeriveKind;
    /** The field of this table that rule reads its value from (null for expr and code rules). */
    from: string | null;
    /** Every field of this table the rules that fill it read (an expr's fields, a code rule the whole row, `when` fields). */
    reads: string[];
    rules: FieldRule[];
};

const targetsOf = (rule: DeriveRule): string[] => (rule.kind === 'code' ? rule.targets : [rule.target]);
const fromOf = (rule: DeriveRule): string | null => ('from' in rule && typeof rule.from === 'string' ? rule.from : null);

/** The derived fields of `table` and where they come from (see the header). */
export function derivedFieldsOf(model: Model, table: DeriveTable): DerivedField[] {
    const out = new Map<string, DerivedField>();
    const own = new Set((table.fields || []).map((f) => f.key));
    for (const set of ruleSetsOf(table)) {
        const details = set.destination.kind === 'details' ? detailsTargetOf(model, set.destination) : null;
        if (set.destination.kind === 'details' && !details) continue;
        const read = details ? workTableOf(table, details) : table;
        const where = details ? details.table.id : table.id;
        for (const rule of set.rules) {
            const reads = ruleReads(rule, read).filter((k) => own.has(k));
            for (const field of targetsOf(rule)) {
                const at = `${where}\u0000${field}`;
                const entry = out.get(at) || {
                    table: where, field, setId: set.id, destination: set.destination, kind: rule.kind, from: fromOf(rule), reads: [], rules: [],
                };
                entry.rules.push({ id: rule.id, kind: rule.kind, from: fromOf(rule) });
                entry.reads = [...new Set([...entry.reads, ...reads])];
                out.set(at, entry);
            }
        }
    }
    return [...out.values()];
}
