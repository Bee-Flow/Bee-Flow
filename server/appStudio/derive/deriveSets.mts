/**
 * ALL the rule sets of a table opened for one run (a write, a backfill job, a dry run): the set of
 * `table.derive` (fields of the row) and the sets of `table.deriveDetails` (a details table each,
 * deriveDetails.mts), in the order they run, each as a session of its own (deriveSession.mts).
 *
 *   const run = openRuleSets({ app, model, table }, { dryRun });
 *   try { …run.sets[i].session.apply(rows)… } finally { run.close(); }
 *
 * A details set whose table or link the model no longer has is left out (the validator refuses
 * such a model on save; this is a model saved before). Throws on rules the validator refuses.
 */

import { openDerive, type DeriveSession, type DeriveSessionOpts } from './deriveSession.mts';
import { ruleSetsOf, type DeriveRuleSet, type DeriveTable } from './deriveShape.mts';
import { detailsTargetOf, workTableOf, type DetailsTarget } from './deriveDetails.mts';

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };

export type OpenedSet = { set: DeriveRuleSet; session: DeriveSession; details: DetailsTarget | null };
export type RuleSetsRun = {
    sets: OpenedSet[];
    /** The fields of the table the sets read. */
    sources: string[];
    /** The fields of the table the fields set writes. */
    targets: string[];
    close: () => void;
};

/** Open every rule set of `ctx.table` (a set with nothing to run is left out). */
export function openRuleSets(ctx: { app: App; model: Model; table: DeriveTable }, opts: Omit<DeriveSessionOpts, 'rules'> = {}): RuleSetsRun {
    const sets: OpenedSet[] = [];
    const close = (): void => { for (const o of sets) o.session.close(); };
    try {
        for (const set of ruleSetsOf(ctx.table)) {
            const details = set.destination.kind === 'details' ? detailsTargetOf(ctx.model, set.destination) : null;
            if (set.destination.kind === 'details' && !details) continue;
            const table = details ? workTableOf(ctx.table, details) : ctx.table;
            const session = openDerive({ app: ctx.app, model: ctx.model, table }, { ...opts, rules: set.rules });
            if (session.active) sets.push({ set, session, details });
        }
    } catch (e) {
        close();
        throw e;
    }
    const own = new Set((ctx.table.fields || []).map((f) => f.key));
    return {
        sets,
        sources: [...new Set(sets.flatMap((o) => o.session.sources))].filter((k) => own.has(k)),
        targets: sets.filter((o) => !o.details).flatMap((o) => o.session.targets),
        close,
    };
}
