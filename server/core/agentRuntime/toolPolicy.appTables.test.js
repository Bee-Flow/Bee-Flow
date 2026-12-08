/**
 * The `appTables` grant section of an agent config: App Studio tables an agent
 * may look rows up in, keyed "<appId>/<tableId>". Same shape, same narrowing
 * and same caps as `datatables`; reserved (never read as an app entry) and
 * gating (a grant is a curation).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/agentRuntime/toolPolicy.appTables.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const P = require('./toolPolicy');

test('appTables is a reserved key and a gating one', () => {
    assert.ok(P.RESERVED_TOOL_KEYS.includes('appTables'));
    assert.ok(P.GATING_RESERVED_KEYS.includes('appTables'));
    assert.strictEqual(P.hasCuratedGrants({ appTables: { 'app-1/tbl_a': { scope: 'all', columns: '*' } } }), true);
});

test('appTables normalises like datatables: unknown scope reads own, bad columns read none', () => {
    const out = P.normaliseToolsConfig({
        tools: { appTables: { 'app-1/t1': { scope: 'everything', columns: ['a', 7, 'b'] }, 'app-1/t2': {}, 'app-1/t3': 'x', 'app-1/t4': { columns: 'a' } } },
    });
    assert.deepStrictEqual(out.tools.appTables['app-1/t1'], { scope: 'own', columns: ['a', 'b'] });
    assert.deepStrictEqual(out.tools.appTables['app-1/t2'], { scope: 'own', columns: '*' });
    assert.deepStrictEqual(out.tools.appTables['app-1/t3'], { scope: 'own', columns: [] });
    assert.deepStrictEqual(out.tools.appTables['app-1/t4'].columns, []);
    assert.ok(out.warnings.some((w) => /appTables\.app-1\/t1/.test(w) && /scope/.test(w)), out.warnings.join('|'));
    assert.ok(!('app-1/t1' in out.tools), 'never read as an app entry');
});

test('appTables keeps at most 25 grants, and a non-object section is dropped', () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`app/t${i}`, { scope: 'all' }]));
    assert.strictEqual(Object.keys(P.normaliseToolsConfig({ tools: { appTables: many } }).tools.appTables).length, 25);
    assert.strictEqual(Object.keys(P.appTableGrantsOf({ appTables: many })).length, 25);
    const dropped = P.normaliseToolsConfig({ tools: { appTables: ['x'] } });
    assert.ok(!('appTables' in dropped.tools));
});

test('appTableGrantsOf reads what the normaliser writes, and never throws', () => {
    const raw = { 'a/t1': { scope: 'all', columns: ['x'] }, 'a/t2': 'junk', 'a/t3': { scope: 'ALL' } };
    const written = P.normaliseToolsConfig({ tools: { appTables: raw } }).tools.appTables;
    assert.deepStrictEqual(P.appTableGrantsOf({ appTables: raw }), written);
    assert.deepStrictEqual(P.appTableGrantsOf(null), {});
    const hostile = { get appTables() { throw new Error('boom'); } };
    assert.deepStrictEqual(P.appTableGrantsOf(hostile), {});
});
