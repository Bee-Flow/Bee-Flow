/** Exact 0/1 knapsack. Costs and benefits are integers in hundredths, with no silent rounding. */
import type { Budget } from './options.mts';
import { cell, compare, nameOf, numeric, refuse, type Row } from './values.mts';

type Candidate = { label: string; cost: number; value: number };

export function units(input: unknown): number {
    const n = numeric(input);
    const cents = Math.round(n * 100);
    if (n < 0 || n > 1e9 || cents / 100 !== n) {
        refuse('optimize_units', 'Use non-negative numbers up to one billion with at most two decimal places.');
    }
    return cents;
}

export function requireUnique(labels: string[]) {
    if (new Set(labels).size !== labels.length) refuse('optimize_duplicate', 'Choose a unique label for each item or stop.');
}

function gcd(a: number, b: number): number {
    while (b) [a, b] = [b, a % b];
    return a;
}

/** Each item sees only the previous row of values. On equal benefit, spend less, then prefer earlier labels. */
function choose(items: Candidate[], capacity: number): Candidate[] {
    const feasible = items.filter((item) => item.cost <= capacity && item.value > 0);
    if (feasible.reduce((n, item) => n + item.cost, 0) <= capacity) return feasible;
    const divisor = feasible.reduce((n, item) => gcd(n, item.cost), 0);
    const limit = Math.floor(capacity / divisor);
    if (limit > 100_000 || (limit + 1) * feasible.length > 3_000_000) {
        refuse('budget_complex', 'This budget has too many combinations. Use coarser cost units or fewer options.');
    }
    const best = new Float64Array(limit + 1);
    const used = new Float64Array(limit + 1);
    const taken = new Uint8Array((limit + 1) * feasible.length);
    for (const [i, item] of feasible.entries()) {
        const cost = item.cost / divisor;
        for (let j = limit; j >= cost; j--) {
            const benefit = best[j - cost] + item.value;
            const spent = used[j - cost] + cost;
            if (benefit < best[j] || (benefit === best[j] && spent >= used[j])) continue;
            best[j] = benefit;
            used[j] = spent;
            taken[i * (limit + 1) + j] = 1;
        }
    }
    const selected: Candidate[] = [];
    let left = limit;
    for (let i = feasible.length - 1; i >= 0; i--) {
        if (!taken[i * (limit + 1) + left]) continue;
        selected.push(feasible[i]);
        left -= feasible[i].cost / divisor;
    }
    return selected.reverse();
}

export function budget(rows: Row[], opts: Budget) {
    if (rows.length > 250) refuse('budget_limit', 'Choose at most 250 options for a budget plan.');
    const capacity = units(opts.capacity);
    const items = rows.map((row) => ({
        label: nameOf(row, opts.labelField), cost: units(cell(row, opts.costField)), value: units(cell(row, opts.valueField)),
    })).sort((a, b) => compare(a.label, b.label));
    requireUnique(items.map((item) => item.label));
    const selected = choose(items, capacity);
    const spent = selected.reduce((n, item) => n + item.cost, 0);
    return {
        kind: opts.kind, mode: opts.mode, capacity: opts.capacity, spent: spent / 100, remaining: (capacity - spent) / 100,
        totalValue: selected.reduce((n, item) => n + item.value, 0) / 100,
        rows: selected.map(({ label, cost, value }) => ({ label, cost: cost / 100, value: value / 100 })),
    };
}
