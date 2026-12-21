/** Shared final-state checks for the two engines and the owner's impact preview. */
import { isDeepStrictEqual } from 'node:util';
import { conflicts } from './evaluate.mts';
import { identifier, tableIdentifier, type Policy } from './policy.mts';
import type { Actor, Change, Context } from './review.mts';
import type { Rows } from './schema.mts';

export function ruleRefusal(message: string) {
    return Object.assign(new Error(message), { code: 'business_rule', status: 422, safe: true });
}

export function checkReviewVersion(policy: Policy | undefined, actor: Actor) {
    if (actor.ruleVersion !== undefined && (policy?.version ?? 0) !== actor.ruleVersion) {
        throw ruleRefusal('The business rules changed after this request. Ask for approval again.');
    }
}

export function activationConflicts(policy: Policy, previous: Policy | undefined, rows: Rows) {
    // A detail table may itself require a decision. An unchanged parent rule
    // cannot attest to the prior approval of any rule on its detail table.
    const retained = new Set(policy.rules
        .filter(r => r.kind === 'approval' && previous?.rules.some(old => isDeepStrictEqual(r, old)))
        .map(r => r.id));
    return conflicts(policy, { mode: 'activation', rows, before: {}, actor: {}, changes: [], retained });
}

/** Standalone saves, bulk writes and full transactions all go through this check.
 * On refusal, throw BEFORE the surrounding database transaction commits. */
export function checkWrite(policy: Policy, rows: Rows, before: Rows, actor: Actor) {
    const ctx: Context = { mode: 'write', rows, before, actor, changes: [] };
    const [violation] = conflicts(policy, ctx);
    if (violation) throw ruleRefusal(violation.message);
    return ctx.changes;
}

export function checkActivation(next: Policy, previous: Policy | undefined, rows: Rows) {
    if (previous && previous.version > next.version) throw ruleRefusal('The active business rules have changed. Reload the model.');
    if (previous?.version === next.version && !isDeepStrictEqual(previous.rules, next.rules)) {
        throw ruleRefusal('The protected fields changed. Update the active rules before changing these fields.');
    }
    const [violation] = activationConflicts(next, previous, rows);
    if (violation) throw ruleRefusal(violation.message);
}

/** Invalidating a decision updates only server-controlled fields. Advance the stamp even when
 * two edits happened in the same millisecond so a stale review cannot compare equal. */
export function invalidateSql(policy: Policy, change: Change, dialect: 'pg' | 'sqlite', schema?: string) {
    const { rule, previous, reset, id } = change;
    const table = tableIdentifier(policy.tables[rule.tableId].key, schema);
    const stamp = new Date(Math.max(Date.now(), (Date.parse(previous || '') || 0) + 1)).toISOString();
    const values = [stamp, ...(reset ? [rule.pending] : []), id];
    const bind = (i: number) => dialect === 'pg' ? '$' + String(i) : '?';
    const status = reset ? ', ' + identifier(rule.status) + '=' + bind(2) : '';
    return { sql: 'UPDATE ' + table + ' SET updated_at=' + bind(1) + status + ' WHERE id=' + bind(values.length), values };
}
