/** Evaluate the entire proposed commit, independent of screen filters, pagination or row visibility. */
import { add, amount, compareAmounts, type Amount } from './amount.mts';
import { acceptsApproval, type Context } from './review.mts';
import type { Category, Comparison, Rule, Rows } from './schema.mts';
import type { Executable, Policy } from './policy.mts';

type Compare = Comparison & Pick<Executable, 'category' | 'target'>;
type Total = Extract<Rule, { kind: 'total' }>;
type Transition = Extract<Rule, { kind: 'transition' }>;

function compare(a: unknown, b: unknown, type?: Category) {
    if (type === 'numeric') {
        const first = amount(a), second = amount(b);
        return first && second ? compareAmounts(first, second) : null;
    }
    if (a == null || b == null || a === '' || b === '') return null;
    if (type === 'date' || type === 'datetime') {
        const x = Date.parse(String(a)), y = Date.parse(String(b));
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        return x === y ? 0n : 1n;
    }
    return a === b ? 0n : 1n;
}

function condition(rule: Compare, a: unknown, b: unknown) {
    const n = compare(a, b, rule.category);
    if (n === null) return false;
    switch (rule.op) {
        case 'eq': return n === 0n;
        case 'ne': return n !== 0n;
        case 'lt': return n < 0n;
        case 'lte': return n <= 0n;
        case 'gt': return n > 0n;
        case 'gte': return n >= 0n;
    }
}

function compares(r: Compare, rows: Rows) {
    const table = rows[r.tableId] ?? [];
    if (r.kind === 'check') return table.every(row => condition(r, row[r.field], r.otherField ? row[r.otherField] : r.value));
    const parents = new Map((rows[r.target ?? ''] ?? []).map(row => [row.id, row[r.relatedField]]));
    return table.every(row => condition(r, row[r.field], parents.get(String(row[r.relation] ?? ''))));
}

function withinTotal(rule: Total, rows: Rows) {
    const sums = new Map<unknown, Amount>();
    const cap = amount(rule.limit);
    if (!cap) return false;
    for (const row of rows[rule.tableId] ?? []) {
        const group = rule.group ? row[rule.group] ?? null : null;
        const n = amount(row[rule.field]);
        if (!n) return false;
        const sum = sums.get(group);
        sums.set(group, sum ? add(sum, n) : n);
    }
    for (const total of sums.values()) if (compareAmounts(total, cap) > 0n) return false;
    return true;
}

function transitions(r: Transition, ctx: Context) {
    if (ctx.mode === 'activation') return true;
    const before = new Map((ctx.before[r.tableId] ?? []).map(row => [row.id, row[r.field]]));
    for (const row of ctx.rows[r.tableId] ?? []) {
        if (row[r.field] !== r.to || before.get(row.id) === r.to) continue;
        if (before.get(row.id) !== r.from || !r.roles.includes(ctx.actor.role ?? '')) return false;
    }
    return true;
}

function passes(r: Executable, ctx: Context): boolean {
    switch (r.kind) {
        case 'check': case 'related': return compares(r, ctx.rows);
        case 'transition': return transitions(r, ctx);
        case 'total': return withinTotal(r, ctx.rows);
        case 'approval': return acceptsApproval(r, ctx);
        default: return false;
    }
}

/** Resolve approval resets first. Other rules see exactly the state which would be stored. */
export function conflicts(policy: Policy, ctx: Context) {
    const rules = [...policy.rules.filter(r => r.kind === 'approval'), ...policy.rules.filter(r => r.kind !== 'approval')];
    return rules.filter(rule => !passes(rule, ctx)).map(r => ({ ruleId: r.id, message: r.message }));
}

export function ruleTests(policy: Policy, source: Rule[]) {
    return source.flatMap((rule, n) => (rule.examples ?? []).map((example, index) => {
        const ctx: Context = { rows: structuredClone(example.rows), before: example.before ?? {}, mode: 'test',
            actor: { role: example.role }, changes: [] };
        const allowed = passes(policy.rules[n], ctx);
        return { ruleId: rule.id, index, allowed, expected: example.expected, ...(!allowed && { message: rule.message }) };
    }));
}
