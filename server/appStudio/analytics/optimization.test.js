'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, parseOptions } = require('./engine.mts');

function plan(mode, options) {
    return (rows, extra = {}) => analyze(rows, parseOptions({ kind: 'optimize', labelField: 'id', mode, ...options, ...extra }));
}
const budget = plan('budget', { costField: 'cost', valueField: 'value' });
const assign = plan('assignment', { costField: 'cost', resourceField: 'person' });
const trip = plan('route', { latitudeField: 'lat', longitudeField: 'lon', start: 'A' });

test('budget selection beats a greedy ratio, includes free items once and uses exact cents', () => {
    const rows = [
        { id: 'A', cost: 0.1, value: 60 }, { id: 'B', cost: 0.2, value: 100 },
        { id: 'C', cost: 0.3, value: 120 }, { id: 'D', cost: 0, value: 2 },
    ];
    const result = budget(rows, { capacity: 0.5 });
    assert.equal(result.spent, 0.5);
    assert.equal(result.remaining, 0);
    assert.equal(result.totalValue, 222);
    assert.deepEqual(result.rows.map((r) => r.label), ['B', 'C', 'D']);
    assert.equal(budget(rows, { capacity: 0 }).totalValue, 2);
    assert.deepEqual(budget(rows.reverse(), { capacity: 0.5 }), result);
    assert.throws(() => budget(rows, { capacity: 1.007 }), { code: 'optimize_units' });
    assert.throws(() => budget([...rows, rows[0]], { capacity: 9 }), { code: 'optimize_duplicate' });
    assert.throws(() => budget([{ id: 'x', cost: 10000, value: 2 }, { id: 'y', cost: 0.01, value: 1 }], { capacity: 10000 }), { code: 'budget_complex' });
});

test('budget solver agrees with exhaustive subsets and the lower spend tie break', () => {
    for (let n = 1; n <= 50; n++) {
        const rows = Array.from({ length: 8 }, (_, j) => ({ id: j, cost: (n * j + n) % 17, value: (n + j * 3) % 11 }));
        let best = { cost: 0, value: 0 };
        for (let mask = 1; mask < 256; mask++) {
            const option = rows.filter((_, j) => mask & (1 << j)).reduce((acc, r) =>
                ({ cost: acc.cost + r.cost, value: acc.value + r.value }), { cost: 0, value: 0 });
            if (option.cost <= n && (option.value > best.value || (option.value === best.value && option.cost < best.cost))) best = option;
        }
        const result = budget(rows, { capacity: n });
        assert.deepEqual([result.spent, result.totalValue], [best.cost, best.value]);
        assert.equal(result.rows.reduce((a, r) => a + r.cost, 0), result.spent);
    }
});

test('assignment prioritises coverage, respects missing pairs and reports unassigned tasks', () => {
    const pairs = [
        { id: 'A', person: 'X', cost: 5 }, { id: 'A', person: 'Y', cost: 20 },
        { id: 'B', person: 'X', cost: 8 }, { id: 'C', person: 'X', cost: 4.5 },
    ];
    const result = assign(pairs);
    assert.equal(result.totalCost, 24.5);
    assert.deepEqual(result.rows, [{ label: 'A', resource: 'Y', cost: 20 }, { label: 'C', resource: 'X', cost: 4.5 }]);
    assert.deepEqual(result.unassigned, ['B']);
    assert.deepEqual(assign(pairs.reverse()), result);
    assert.throws(() => assign([...pairs, pairs[0]]), { code: 'assignment_duplicate' });
    assert.throws(() => assign([{ ...pairs[0], cost: -1 }]), { code: 'optimize_units' });
});

test('for every nonempty 3 by 3 eligibility graph, assignment matches exhaustive search', () => {
    function best(pairs, used = new Set(), i = 0) {
        if (i === 3) return [0, 0];
        let result = best(pairs, used, i + 1);
        for (const pair of pairs.filter((p) => p.id === i && !used.has(p.person))) {
            const [count, cost] = best(pairs, new Set([...used, pair.person]), i + 1);
            if (count + 1 > result[0] || (count + 1 === result[0] && cost + pair.cost < result[1])) result = [count + 1, cost + pair.cost];
        }
        return result;
    }
    for (let mask = 1; mask < 512; mask++) {
        const pairs = Array.from({ length: 9 }, (_, i) => ({ id: i % 3, person: Math.floor(i / 3), cost: (i * mask + 4) % 7 }))
            .filter((_, i) => mask & (1 << i));
        const result = assign(pairs);
        assert.deepEqual([result.rows.length, result.totalCost], best(pairs));
        assert.equal(new Set(result.rows.map((r) => r.resource)).size, result.rows.length);
    }
});

test('round trip takes the perimeter, returns to its depot and handles the antimeridian', () => {
    const square = [{ id: 'A', lat: 0, lon: 0 }, { id: 'B', lat: 1, lon: 1 }, { id: 'C', lat: 1, lon: 0 }, { id: 'D', lat: 0, lon: 1 }];
    const result = trip(square);
    assert.ok(result.totalKm > 444 && result.totalKm < 445);
    assert.equal(result.distance, 'great-circle');
    assert.equal(result.rows[0].label, 'A');
    assert.equal(result.rows.at(-1).label, 'A');
    assert.equal(new Set(result.rows.map((r) => r.label)).size, 4);
    assert.deepEqual(trip(square.reverse()), result);
    assert.ok(trip([{ id: 'A', lat: 0, lon: 179 }, { id: 'B', lat: 0, lon: -179 }]).totalKm < 445);
    assert.throws(() => trip(square, { start: 'missing' }), { code: 'route_start' });
    assert.throws(() => trip([...square, { id: 'E', lat: 91, lon: 0 }]), { code: 'route_coordinates' });
    assert.throws(() => trip(Array(15).fill(square[0])), { code: 'route_limit' });
});
