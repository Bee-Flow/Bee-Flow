/** A read-only impact preview. Never let a proposed table id choose a physical
 * name or attribute that the saved model does not own. Activation repeats the
 * check in the migration transaction, after waiting for any in-flight writes. */
import { createRequire } from 'node:module';
import { previewPolicy, migrationPolicy } from '../lib/businessRules/lifecycle.mts';
import { type Policy, reads } from '../lib/businessRules/policy.mts';
import { activationConflicts } from '../lib/businessRules/state.mts';
import { type Model, type Row, type Rows, owned, fieldOf } from '../lib/businessRules/schema.mts';

type Query = (ownerId: string, appId: string, sql: string, params: unknown[]) => Promise<{ rows: Row[]; truncated?: boolean }>;
type App = { userId: string; id: string };
type GetModel = (appId: string, ownerId: string) => Promise<{ model?: unknown } | null>;
const nodeRequire = createRequire(import.meta.url);
const runQuery: Query = (...args) => (nodeRequire('../studioAppDbStore') as { query: Query }).query(...args);

function canRead(policy: Policy, current: Model | undefined) {
    return Object.entries(policy.tables).every(([id, projection]) => {
        const table = current && owned(current, id);
        return table?.key === projection.key && projection.fields.every(key => !!fieldOf(table, key));
    });
}

async function sampleAll(app: App, base: string, run: Query) {
    const rows: Row[] = [];
    // The engine caps even internal reads. Use a stable keyset, never the first page alone.
    for (;;) {
        const last = rows.at(-1)?.id;
        const sql = base + (last ? ' WHERE id > ?' : '') + ' ORDER BY id LIMIT 2000';
        const page = await run(app.userId, app.id, sql, last ? [last] : []);
        rows.push(...page.rows);
        if (!page.truncated && page.rows.length < 2000) return rows;
        if (!page.rows.length || rows.at(-1)?.id === last) throw Error('Could not inspect every record for the rule preview.');
    }
}

export async function previewRuleChanges(app: App, model: unknown, getModel: GetModel, query?: Query) {
    const previous = (await getModel(app.id, app.userId))?.model as Model | undefined;
    const { policy, tests } = previewPolicy(model as Model);
    if (!canRead(policy, previous)) return { tests, conflicts: policy.rules.map(r => ({
        ruleId: r.id, message: 'Save the table changes before checking their data.',
    })) };
    const rows: Rows = {};
    for (const { id, sql } of reads(policy, false)) rows[id] = await sampleAll(app, sql, query ?? runQuery);
    return { tests, conflicts: activationConflicts(policy, migrationPolicy(undefined, previous), rows) };
}
