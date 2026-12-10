/**
 * The "Split a column" wizard's result put into the draft model: the fields it made, its rules
 * after the table's own, the linked tables of "Make a list of the values", or with a details
 * destination a new details table (detailsTable.ts). Choice fields get the values their rules
 * give as options (wizardModel.ts).
 */
import type { TranslateFn } from '@/hooks/useTranslation';

import { MAX_DERIVE_RULES, buildLinkedTable, deriveOf, tr, withDerive, withFreshIds } from './deriveModel';
import type { DeriveRule } from './deriveModel';
import { buildDetailsTable, detailsSetsOf } from './detailsTable';
import type { DetailsSet } from './detailsTable';
import { withChoiceOptions } from './wizardModel';
import type { ModelTable } from '../tablesManagerModel';

/** Where the wizard's fields go: this table, or a new details table (detailsTable.ts). */
export type WizardDestination = { kind: 'fields' } | { kind: 'details'; name: string; before: ModelTable | undefined };

/**
 * A list of values ticked for a field that moved to the details table (that table holds it now, so
 * no list can be made from it here): the refusal, or null.
 */
function movedLinkError(before: ModelTable[], after: ModelTable[], tableId: string, links: Record<string, string>, t?: TranslateFn): string | null {
    const fieldsOf = (list: ModelTable[]) => list.find((tb) => tb.id === tableId)?.fields || [];
    const stayed = new Set(fieldsOf(after).map((f) => f.key));
    for (const [from, tableName] of Object.entries(links)) {
        const field = stayed.has(from) ? undefined : fieldsOf(before).find((f) => f.key === from);
        if (field) {
            return tr(t, 'studio_derive.details_reads_moved', '{field} reads {read}, which moves to the details table. Keep the fields on this table, or let the rule read another field.', {
                field: tableName, read: field.name || from,
            });
        }
    }
    return null;
}

/**
 * The wizard's result: the draft tables (with the fields it made), the table's rules
 * followed by the new ones, and for every value ticked in "where the values go" a new
 * linked table with its relation and a link rule after the rules it reads. With a details
 * destination the new fields and their rules go into a new details table instead. Choice
 * fields get the values their rules give as options.
 */
export function applyWizard(tables: ModelTable[], tableId: string, rules: DeriveRule[], links: Record<string, string>, opts: { t?: TranslateFn; destination?: WizardDestination } = {}): { tables: ModelTable[]; error?: string } {
    const { t, destination = { kind: 'fields' } } = opts;
    let next = tables;
    let own = rules;
    let detailsSet: DetailsSet | null = null;
    if (destination.kind === 'details') {
        const res = buildDetailsTable(next, { tableId, name: destination.name, before: destination.before, rules }, t);
        if (res.error || !res.set) return { tables, error: res.error };
        next = res.tables.map((tb) => (tb.id === res.set?.destination.table ? withChoiceOptions(tb, res.set.rules) : tb));
        own = res.stay;
        detailsSet = res.set;
    }
    const moved = detailsSet ? movedLinkError(tables, next, tableId, links, t) : null;
    if (moved) return { tables, error: moved };
    const linkRules: DeriveRule[] = [];
    for (const [from, tableName] of Object.entries(links)) {
        const res = buildLinkedTable(next, { tableId, from, tableName }, t);
        if (res.error || !res.rule) return { tables, error: res.error };
        next = res.tables;
        linkRules.push(res.rule);
    }
    const holder = next.find((tb) => tb.id === tableId);
    if (!holder) return { tables, error: tr(t, 'studio_apps_tables.relations.table_gone', 'That table is gone — reopen the designer.') };
    const all = [...deriveOf(holder), ...withFreshIds([...own, ...linkRules], deriveOf(holder))];
    const sets = [...detailsSetsOf(holder), ...(detailsSet ? [detailsSet] : [])];
    if (all.length + sets.reduce((n, s) => n + s.rules.length, 0) > MAX_DERIVE_RULES) return { tables, error: tr(t, 'studio_derive.too_many', 'A table holds at most {n} rules.', { n: MAX_DERIVE_RULES }) };
    const finish = (tb: ModelTable) => {
        const withRules = withChoiceOptions(withDerive(tb, all), all);
        return detailsSet ? { ...withRules, deriveDetails: sets } : withRules;
    };
    return { tables: next.map((tb) => (tb.id === tableId ? finish(tb) : tb)) };
}
