/** A decision applies to a particular parent row and its complete set of contributing rows. */
import { add, amount, compareAmounts, type Amount } from './amount.mts';
import type { Approval, Row, Rows } from './schema.mts';

export type Review = { tableId: string; id: string; version: string };
export type Actor = { role?: string | null; reviews?: Review[]; ruleVersion?: number; operation?: string };
export type Change = { rule: Approval; id: string; reset: boolean; previous?: string };
export type Context = {
    rows: Rows; before: Rows; actor: Actor; mode: 'write' | 'activation' | 'test'; changes: Change[];
    retained?: ReadonlySet<string>;
};
type Facts = { total: Amount; items: Map<string, string> };
const empty = (): Facts => ({ total: { units: 0n, scale: 0 }, items: new Map() });

export const stamp = (value: unknown) => value instanceof Date ? value.toISOString() : String(value ?? '');

function totals(r: Approval, data: Rows) {
    const totals = new Map<string, Facts>();
    const l = r.lines;
    for (const row of data[l?.tableId ?? r.tableId] ?? []) {
        const owner = l ? row[l.relation] : row.id;
        const value = row[l?.field ?? r.field ?? ''];
        const n = amount(value);
        if (!n || typeof owner !== 'string' || !owner) return null;
        const facts = totals.get(owner) ?? empty();
        facts.total = add(facts.total, n);
        // A replaced detail at the same price still invalidates the decision.
        facts.items.set(row.id, JSON.stringify([value, l ? stamp(row.updated_at) : '']));
        totals.set(owner, facts);
    }
    return totals;
}

function differs(a: Facts, b: Facts) {
    if (a.items.size !== b.items.size) return true;
    for (const [id, value] of a.items) if (b.items.get(id) !== value) return true;
    return false;
}

function reviewed(ctx: Context, r: Approval, old: Row) {
    return ctx.mode === 'test' || !!ctx.actor.reviews?.some(token => token.tableId === r.tableId &&
        token.id === old.id && !!token.version && token.version === stamp(old.updated_at));
}

type Pair = { old?: Row; row: Row; changed: boolean; over: boolean };

function permits(r: Approval, ctx: Context, { old, row, changed, over }: Pair) {
    const next = row[r.status];
    const prior = old?.[r.status];
    if (next === r.pending) return true;
    if (next === r.released && !over) return true;
    if (!old || changed) return false;
    if (next === prior) return true;
    if (!reviewed(ctx, r, old)) return false;
    if (next === r.released) return prior === r.approved;
    return next === r.approved && prior === r.pending && r.roles.includes(ctx.actor.role ?? '');
}

/** Invalidate decisions and advance the parent's optimistic version in the same commit, even for
 * a pending review whose only edit is in a detail. Keep the candidate state private to this run. */
function nextState(rule: Approval, ctx: Context, pair: Pair) {
    const { old, row, changed } = pair;
    if (!old) return;
    const value = row[rule.status];
    const freshStamp = Date.parse(stamp(row.updated_at)) > Date.parse(stamp(old.updated_at));
    if (!changed && (old[rule.status] === value || freshStamp)) return;
    const reset = changed && value === old[rule.status] && (value === rule.approved || value === rule.released);
    if (reset) row[rule.status] = rule.pending;
    if (reset || rule.lines || !freshStamp) {
        ctx.changes.push({ rule, id: row.id, reset, previous: stamp(old.updated_at) });
    }
}

export function acceptsApproval(rule: Approval, ctx: Context): boolean {
    const cap = amount(rule.limit);
    const before = ctx.retained?.has(rule.id) ? ctx.rows : ctx.before;
    const previous = totals(rule, before);
    const current = totals(rule, ctx.rows);
    if (!cap || !previous || !current) return false;
    const original = new Map((before[rule.tableId] ?? []).map(row => [row.id, row]));
    const rows = ctx.rows[rule.tableId] ?? [];
    const ids = new Set(rows.map(row => row.id));
    for (const id of current.keys()) if (!ids.has(id)) return false;
    for (const row of rows) {
        const now = current.get(row.id) ?? empty();
        const old = original.get(row.id);
        const changed = !!old && differs(previous.get(row.id) ?? empty(), now);
        const pair = { old, row, changed, over: compareAmounts(now.total, cap) > 0n };
        nextState(rule, ctx, pair);
        if (!permits(rule, ctx, pair)) return false;
    }
    return true;
}
