/** Maximum-cardinality then minimum-cost assignment over the supplied task/resource pairs. */
import type { Assignment } from './options.mts';
import { units } from './budget.mts';
import { cell, compare, nameOf, refuse, type Row } from './values.mts';

/** Rectangular Hungarian algorithm. A zero sentinel holds the root of each augmenting path. */
function match(costs: number[][]): number[] {
    const n = costs.length;
    const m = costs[0].length;
    const taskPrice = new Float64Array(n + 1);
    const slotPrice = new Float64Array(m + 1);
    const owner = new Int32Array(m + 1);
    const previous = new Int32Array(m + 1);
    for (let root = 1; root <= n; root++) {
        owner[0] = root;
        const slack = new Float64Array(m + 1).fill(Infinity);
        const visited = new Uint8Array(m + 1);
        let slot = 0;
        do {
            visited[slot] = 1;
            const task = owner[slot];
            let next = 0;
            for (let j = 1; j <= m; j++) {
                if (visited[j]) continue;
                const reduced = costs[task - 1][j - 1] - taskPrice[task] - slotPrice[j];
                if (reduced < slack[j]) { slack[j] = reduced; previous[j] = slot; }
                if (slack[j] < slack[next]) next = j;
            }
            const delta = slack[next];
            for (let j = 0; j <= m; j++) {
                if (visited[j]) { taskPrice[owner[j]] += delta; slotPrice[j] -= delta; }
                else slack[j] -= delta;
            }
            slot = next;
        } while (owner[slot]);
        do {
            owner[slot] = owner[previous[slot]];
            slot = previous[slot];
        } while (slot);
    }
    const result = Array<number>(n);
    for (let j = 1; j <= m; j++) if (owner[j]) result[owner[j] - 1] = j - 1;
    return result;
}

export function assign(rows: Row[], opts: Assignment) {
    const pairs = new Map<string, Map<string, number>>();
    const slots = new Set<string>();
    let max = 0;
    for (const row of rows) {
        const label = nameOf(row, opts.labelField);
        const resource = nameOf(row, opts.resourceField);
        const cost = units(cell(row, opts.costField));
        const allowed = pairs.get(label) ?? new Map<string, number>();
        if (allowed.has(resource)) refuse('assignment_duplicate', 'Keep one cost per task and resource pair.');
        pairs.set(label, allowed.set(resource, cost));
        slots.add(resource);
        max = Math.max(max, cost);
    }
    if (pairs.size > 100 || slots.size > 100) refuse('assignment_limit', 'Choose at most 100 tasks and 100 resources.');
    const labels = [...pairs.keys()].sort(compare);
    const resources = [...slots].sort(compare);
    // One unassigned task always costs more than every possible real match combined.
    // There is a spare dummy for every task. A missing pair is always worse than that dummy.
    const penalty = labels.length * max + 1;
    const costs = labels.map((key) => [
        ...resources.map((slot) => pairs.get(key)?.get(slot) ?? 2 * penalty),
        ...labels.map(() => penalty),
    ]);
    const result = match(costs);
    const unassigned: string[] = [];
    let total = 0;
    const assigned = labels.flatMap((label, i) => {
        const j = result[i];
        if (j >= resources.length) { unassigned.push(label); return []; }
        total += costs[i][j];
        return [{ label, resource: resources[j], cost: costs[i][j] / 100 }];
    });
    return { kind: opts.kind, mode: opts.mode, totalCost: total / 100, unassigned, rows: assigned };
}
