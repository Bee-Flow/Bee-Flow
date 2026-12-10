/**
 * The derive rule runtime (deriveCompile.mts): every kind on a few rows, `when`, the cast to the
 * target's type, rules that read an earlier rule's result, the failures that are counted instead
 * of thrown, and the rules left out when a writer does not supply a field they read.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveCompile.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compileDerive } = require('./deriveCompile.mts');
const { storedValue } = require('./deriveCast.mts');

const FIELDS = [
    { key: 'code', type: 'text' },
    { key: 'description', type: 'text' },
    { key: 'supplier', type: 'text' },
    { key: 'speeds', type: 'number', subtype: 'integer' },
    { key: 'teeth', type: 'number' },
    { key: 'category', type: 'select', options: ['bike', 'tyre', 'other'] },
    { key: 'ebike', type: 'bool' },
    { key: 'brand', type: 'text' },
    { key: 'accessories', type: 'text' },
    { key: 'since', type: 'date' },
    { key: 'supplier_ref', type: 'relation', relation: { table: 'tbl_sup00001' } },
];
const TABLE = { id: 'tbl_prc00001', key: 'prices', fields: FIELDS };
const derive = (rules, opts = {}) => compileDerive(TABLE, { rules, ...opts });
const run = async (rules, rows, io, opts) => derive(rules).run(rows, io, opts);
const one = async (rule, row, key = rule.target) => (await run([rule], [row])).rows[0][key];
const d = (description, extra = {}) => ({ description, ...extra });

test('regex: the first pattern that matches gives its group, cast to the target', async () => {
    const rule = { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['\\b(\\d+)\\s?SPD\\b', '(\\d+)-SPEED'] };
    assert.equal(await one(rule, d('BIKE 11SPD 2X')), 11);
    assert.equal(await one(rule, d('bike 9 spd')), 9, 'i is the default flag');
    assert.equal(await one(rule, d('8-SPEED HUB')), 8, 'the second pattern when the first does not match');
    assert.equal(await one(rule, d('BELL')), null);
    assert.equal(await one(rule, d(null)), null);
    assert.equal(await one(rule, {}), null);
    assert.equal(await one({ ...rule, otherwise: 0 }, d('BELL')), 0);
    assert.equal(await one({ ...rule, otherwise: 0 }, d(null)), null, 'an empty source gives nothing, not the stand-in');
    assert.equal(await one({ ...rule, flags: '' }, d('bike 9 spd')), null, 'an empty flags text matches case exactly');
});

test('regex: group 0 is the whole match, and a pattern without a group gives the whole match', async () => {
    const rule = { id: 'dr_brand001', kind: 'regex', target: 'brand', from: 'description', patterns: ['^[A-Z]+'] };
    assert.equal(await one(rule, d('TORVEL RD5')), 'TORVEL');
    assert.equal(await one({ ...rule, patterns: ['^([A-Z])([A-Z]+)'], group: 0 }, d('TORVEL RD5')), 'TORVEL');
    assert.equal(await one({ ...rule, patterns: ['^([A-Z])([A-Z]+)'], group: 2 }, d('TORVEL RD5')), 'ORVEL');
});

test('regex pick: max, min, sum, count and join over every match, with a range that leaves numbers out', async () => {
    const rule = (extra) => ({ id: 'dr_teeth001', kind: 'regex', target: 'teeth', from: 'description', patterns: ['(\\d+)\\s?T(?:\\s|$)'], ...extra });
    const row = d('CASSETTE 9T 12T 300T');
    assert.equal(await one(rule({ pick: 'max' }), row), 300);
    assert.equal(await one(rule({ pick: 'max', range: [2, 200] }), row), 12);
    assert.equal(await one(rule({ pick: 'min' }), row), 9);
    assert.equal(await one(rule({ pick: 'sum', range: [2, 200] }), row), 21);
    assert.equal(await one(rule({ pick: 'count' }), row), 3);
    assert.equal(await one(rule({ pick: 'first', range: [10, 20] }), row), 12, 'first within the range');
    assert.equal(await one(rule({ pick: 'max', range: [500, 900] }), row), null, 'nothing in range is no value');
    assert.equal(await one({ ...rule({ pick: 'join' }), target: 'accessories' }, row), '9, 12, 300');
    assert.equal(await one(rule({ pick: 'max', otherwise: 0 }), d('CASSETTE')), 0);
});

test('regex on a yes/no target says whether a pattern occurs', async () => {
    const rule = { id: 'dr_ebike001', kind: 'regex', target: 'ebike', from: 'description', patterns: ['\\bEBIKE\\b|\\d+WH'] };
    assert.equal(await one(rule, d('CITY BIKE 500WH')), true);
    assert.equal(await one(rule, d('CITY BIKE')), false);
    assert.equal(await one(rule, d(null)), null, 'nothing to judge is no answer');
});

test('keywords: the first case with a matching pattern wins; otherwise the stand-in', async () => {
    const rule = {
        id: 'dr_categ001', kind: 'keywords', target: 'category', from: 'description', otherwise: 'other',
        cases: [{ value: 'bike', patterns: ['\\bBIKE\\b', '\\bFRAMESET\\b'] }, { value: 'tyre', patterns: ['\\bTYRE\\b', '\\bTUBE\\b'] }],
    };
    assert.equal(await one(rule, d('FRAMESET WITH 2 X TUBE')), 'bike', 'case order decides');
    assert.equal(await one(rule, d('tube 700c')), 'tyre');
    assert.equal(await one(rule, d('BELL')), 'other');
    assert.equal(await one({ ...rule, otherwise: undefined }, d('BELL')), null);
});

test('split: one part by position, from the end with a negative one', async () => {
    const rule = (position, extra = {}) => ({ id: 'dr_brand001', kind: 'split', target: 'brand', from: 'description', separator: ' ', position, ...extra });
    assert.equal(await one(rule(0), d('TORVEL RD5 BIKE')), 'TORVEL');
    assert.equal(await one(rule(-1), d('TORVEL RD5 BIKE')), 'BIKE');
    assert.equal(await one(rule(7), d('TORVEL RD5')), null);
    assert.equal(await one({ ...rule(1), separator: ';' }, d('a; b ;c')), 'b', 'trimmed unless trim is false');
    assert.equal(await one({ ...rule(1), separator: ';', trim: false }, d('a; b ;c')), ' b ');
});

test('map: a code to its label, or a list of codes split, mapped and joined', async () => {
    const rule = (extra = {}) => ({ id: 'dr_acces001', kind: 'map', target: 'accessories', from: 'supplier', values: { L: 'lights', R: 'rack', TL: 'tubeless' }, ...extra });
    assert.equal(await one(rule(), { supplier: 'L' }), 'lights');
    assert.equal(await one(rule(), { supplier: ' l ' }), 'lights', 'trimmed, any case');
    assert.equal(await one(rule(), { supplier: 'Z' }), null);
    assert.equal(await one(rule({ otherwise: '?' }), { supplier: 'Z' }), '?');
    assert.equal(await one(rule({ splitBy: '+' }), { supplier: 'L+R+Z' }), 'lights, rack, Z', 'an unknown code stays as written');
    assert.equal(await one(rule({ splitBy: '+', join: ' / ', otherwise: '?' }), { supplier: 'L+Z' }), 'lights / ?');
    assert.equal(await one(rule({ splitBy: '+' }), { supplier: ' + ' }), null);
});

test('expr: a formula over the row\'s fields; `row.<key>` reaches any of them', async () => {
    const rule = (expr, target = 'speeds') => ({ id: 'dr_expr0001', kind: 'expr', target, expr });
    const pattern = '\\\\b(\\\\d)\\\\s?X\\\\s?(\\\\d+)\\\\s?SPD';
    const product = `number(regexExtract(description, "${pattern}", 1, "i")) * number(regexExtract(description, "${pattern}", 2, "i"))`;
    assert.equal(await one(rule(product), d('BIKE 2x11 SPD')), 22);
    assert.equal(await one(rule('upper(row.supplier)', 'brand'), { supplier: 'north' }), 'NORTH');
    assert.equal(await one(rule('missing', 'brand'), {}), null);
    assert.equal(await one(rule('speeds != null && !contains(upper(description), "FRAMESET") ? "bike" : "other"', 'category'), d('TORVEL', { speeds: 4 })), 'bike');
});

test('a later rule reads an earlier rule\'s result, and `when` leaves a row as the earlier rules made it', async () => {
    const rules = [
        { id: 'dr_categ001', kind: 'keywords', target: 'category', from: 'description', cases: [{ value: 'bike', patterns: ['BIKE'] }], otherwise: 'other' },
        { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['(\\d+)SPD'], when: { field: 'category', op: 'eq', value: 'bike' } },
        { id: 'dr_speeds02', kind: 'regex', target: 'speeds', from: 'description', patterns: ['(\\d+) SPEED'], when: { field: 'speeds', op: 'isNull' } },
    ];
    const out = await run(rules, [d('BIKE 11SPD'), d('BELL 3SPD'), d('BIKE 8 SPEED'), d('BELL 5 SPEED', { speeds: 99 })]);
    assert.deepEqual(out.rows.map((r) => [r.category, r.speeds]), [['bike', 11], ['other', null], ['bike', 8], ['other', 5]]);
    assert.equal(out.errors, 0);
});

test('every target starts empty: a value no rule gives any more is cleared, other fields are untouched', async () => {
    const rule = { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['(\\d+)SPD'], when: { field: 'supplier', op: 'eq', value: 'North' } };
    const out = await run([rule], [{ description: '4SPD', supplier: 'South', speeds: 7, brand: 'kept' }]);
    assert.deepEqual(out.rows[0], { description: '4SPD', supplier: 'South', speeds: null, brand: 'kept' });
});

test('when: every operator', async () => {
    const rule = (when) => ({ id: 'dr_brand001', kind: 'split', target: 'brand', from: 'description', separator: ' ', position: 0, when });
    const hit = async (when, row) => (await one(rule(when), { description: 'X y', ...row })) === 'X';
    assert.equal(await hit({ field: 'supplier', op: 'eq', value: 'North' }, { supplier: ' North ' }), true);
    assert.equal(await hit({ field: 'supplier', op: 'eq', value: 'North' }, { supplier: 'north' }), false);
    assert.equal(await hit({ field: 'speeds', op: 'eq', value: 4 }, { speeds: 4 }), true);
    assert.equal(await hit({ field: 'supplier', op: 'neq', value: 'North' }, {}), true);
    assert.equal(await hit({ field: 'supplier', op: 'in', value: ['North', 'East'] }, { supplier: 'East' }), true);
    assert.equal(await hit({ field: 'supplier', op: 'in', value: ['North'] }, {}), false);
    assert.equal(await hit({ field: 'supplier', op: 'isNull' }, { supplier: '' }), true);
    assert.equal(await hit({ field: 'supplier', op: 'isNotNull' }, { supplier: 'x' }), true);
    assert.equal(await hit({ field: 'supplier', op: 'matches', value: '^nor' }, { supplier: 'North' }), true);
    assert.equal(await hit({ field: 'supplier', op: 'matches', value: '^nor' }, {}), false);
});

test('a result that does not fit its field leaves it empty and is counted, never thrown', async () => {
    const rules = [
        { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['G([\\d.,]+)'] },
        { id: 'dr_categ001', kind: 'regex', target: 'category', from: 'description', patterns: ['^(\\w+)'] },
        { id: 'dr_since001', kind: 'split', target: 'since', from: 'supplier', separator: '|', position: 0 },
    ];
    const out = await run(rules, [d('bike G4', { supplier: '2026-03-01' }), d('lamp G4,5', { supplier: 'soon' }), d('tyre Gx')], {}, { explain: true });
    assert.deepEqual(out.rows.map((r) => [r.speeds, r.category, r.since]), [[4, 'bike', '2026-03-01'], [null, null, null], [null, 'tyre', null]]);
    assert.equal(out.errors, 3);
    assert.deepEqual(out.rowErrors, [[], ['dr_speeds01: the result is not a whole number', 'dr_categ001: the result is not one of the field\'s choices', 'dr_since001: the result is not a date'], []]);
    assert.equal((await run(rules, [d('lamp G4,5')])).rowErrors, null, 'the sentences are only kept when asked for');
});

test('a formula that fails on a row is counted for that row only', async () => {
    const rule = { id: 'dr_expr0001', kind: 'expr', target: 'brand', expr: 'join(range(speeds), "-")' };
    const out = await run([rule], [d('a', { speeds: 3 }), d('a', { speeds: 1e9 })], {}, { explain: true });
    assert.equal(out.rows[0].brand, '0-1-2');
    assert.equal(out.rows[1].brand, null);
    assert.equal(out.errors, 1);
    assert.match(out.rowErrors[1][0], /^dr_expr0001: the rule could not be worked out for this row$/);
});

test('code: one call per batch with the rows that pass `when`; only the rule\'s targets are taken', async () => {
    const rule = { id: 'dr_code0001', kind: 'code', targets: ['brand', 'speeds'], code: 'function derive(row) {}', when: { field: 'supplier', op: 'isNotNull' } };
    const calls = [];
    const io = {
        code: async (r, rows) => {
            calls.push([r.id, rows.length]);
            return rows.map((row) => (row.description === 'boom' ? { __error: 'TypeError: x' } : { brand: `B-${row.description}`, speeds: '7', category: 'bike', code: 'overwritten?' }));
        },
    };
    const out = await run([rule], [d('a', { supplier: 's', code: 'K1' }), d('b'), d('boom', { supplier: 's' })], io, { explain: true });
    assert.deepEqual(calls, [['dr_code0001', 2]]);
    assert.deepEqual(out.rows.map((r) => [r.code, r.brand, r.speeds, r.category]), [['K1', 'B-a', 7, undefined], [undefined, null, null, undefined], [undefined, null, null, undefined]]);
    assert.equal(out.errors, 1);
    assert.match(out.rowErrors[2][0], /^dr_code0001: the code failed: TypeError: x$/);
});

test('code without a sandbox, or a batch the sandbox refuses: every row of the rule is counted, nothing throws', async () => {
    const rule = { id: 'dr_code0001', kind: 'code', targets: ['brand'], code: 'function derive(row) {}' };
    const none = await run([rule], [d('a'), d('b')], {}, { explain: true });
    assert.equal(none.errors, 2);
    assert.match(none.rowErrors[0][0], /code rules cannot run here/);
    const refused = await run([rule], [d('a')], { code: async () => { throw new Error('Code step exceeded CPU limit (5000ms)'); } }, { explain: true });
    assert.equal(refused.errors, 1);
    assert.match(refused.rowErrors[0][0], /the code could not run: Code step exceeded CPU limit/);
    const odd = await run([rule], [d('a')], { code: async () => ['text'] }, { explain: true });
    assert.match(odd.rowErrors[0][0], /the code returned no object/);
});

test('link: the distinct values of a batch are resolved in one call and the relation gets the id', async () => {
    const rule = { id: 'dr_link0001', kind: 'link', target: 'supplier_ref', from: 'supplier', table: 'tbl_sup00001', matchField: 'name' };
    const asked = [];
    const io = { link: async (_r, values) => { asked.push(values); return new Map(values.filter((v) => v !== 'Gone').map((v) => [v, `id-${v}`])); } };
    const out = await run([rule], [{ supplier: 'North' }, { supplier: ' North ' }, { supplier: 'East' }, { supplier: '' }, { supplier: 'Gone' }], io);
    assert.deepEqual(asked, [['North', 'East', 'Gone']]);
    assert.deepEqual(out.rows.map((r) => r.supplier_ref), ['id-North', 'id-North', 'id-East', null, null]);
    assert.equal(out.errors, 1, 'a value that could not be found or made is counted');
    const lookupOnly = await run([{ ...rule, create: false }], [{ supplier: 'Gone' }], io);
    assert.equal(lookupOnly.errors, 0, 'with create false a missing row is not a failure');
    assert.equal((await run([rule], [{ supplier: 'North' }])).rows[0].supplier_ref, null, 'without a resolver the relation stays empty');
});

test('what a compiled rule set says about itself: targets, the stored fields it reads, code and link', () => {
    const c = derive([
        { id: 'dr_categ001', kind: 'keywords', target: 'category', from: 'description', cases: [{ value: 'bike', patterns: ['x'] }] },
        { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['x'], when: { field: 'category', op: 'eq', value: 'bike' } },
        { id: 'dr_expr0001', kind: 'expr', target: 'brand', expr: 'upper(supplier) + toStr(speeds)' },
    ]);
    assert.deepEqual(c.targets, ['category', 'speeds', 'brand']);
    assert.deepEqual(c.sources.sort(), ['description', 'supplier']);
    assert.equal(c.hasCode, false);
    assert.equal(c.hasLink, false);
    assert.equal(derive([{ id: 'dr_code0001', kind: 'code', targets: ['brand'], code: 'x' }]).hasCode, true);
    assert.ok(derive([{ id: 'dr_code0001', kind: 'code', targets: ['brand'], code: 'x' }]).sources.includes('description'), 'code reads the whole row');
});

test('a writer that does not supply a field: the rules reading it are left out and their targets untouched', async () => {
    const rules = [
        { id: 'dr_brand001', kind: 'split', target: 'brand', from: 'description', separator: ' ', position: 0 },
        { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'supplier', patterns: ['(\\d+)'] },
        { id: 'dr_acces001', kind: 'map', target: 'accessories', from: 'speeds', values: { 4: 'four' } },
        { id: 'dr_categ001', kind: 'keywords', target: 'category', from: 'brand', cases: [{ value: 'bike', patterns: ['^TORVEL$'] }] },
    ];
    const c = derive(rules, { available: ['code', 'description'] });
    assert.deepEqual(c.skipped, ['dr_speeds01', 'dr_acces001'], 'the rule reading the missing field, and the one reading its result');
    assert.deepEqual(c.targets, ['brand', 'category']);
    const out = await c.run([{ description: 'TORVEL X', speeds: 5 }]);
    assert.deepEqual(out.rows[0], { description: 'TORVEL X', speeds: 5, brand: 'TORVEL', category: 'bike' });
    assert.deepEqual(derive(rules).skipped, [], 'without the list every rule runs');
});

test('patterns are compiled once per run: a rule set past the engine cache still runs every row', async () => {
    const rules = Array.from({ length: 30 }, (_, r) => ({
        id: `dr_r${String(r).padStart(6, '0')}`, kind: 'keywords', target: 'brand', from: 'description',
        when: { field: 'supplier', op: 'eq', value: `s${r}` },
        cases: Array.from({ length: 10 }, (_c, c) => ({ value: `v${r}-${c}`, patterns: [`\\bW${r}X${c}\\b`] })),
    }));
    const c = derive(rules);
    const out = await c.run([{ description: 'W29X9', supplier: 's29' }, { description: 'W0X0', supplier: 's0' }]);
    assert.deepEqual(out.rows.map((r) => r.brand), ['v29-9', 'v0-0']);
});

test('stored values read like imported ones: yes/no, numbers and dates', () => {
    assert.equal(storedValue(1, 'bool'), true);
    assert.equal(storedValue('f', 'bool'), false);
    assert.equal(storedValue('12.50', 'number'), 12.5);
    assert.equal(storedValue(new Date('2026-03-01T00:00:00Z'), 'date'), '2026-03-01');
    assert.equal(storedValue('2026-03-01 10:00:00+00', 'datetime'), '2026-03-01T10:00:00.000Z');
    assert.equal(storedValue(null, 'text'), null);
    assert.equal(storedValue('x', 'text'), 'x');
});

test('a list of choices (multiselect): every match, every matching case, every mapped code; values outside the options do not fit', async () => {
    const listTable = { ...TABLE, fields: [...FIELDS, { key: 'features', type: 'multiselect', options: ['disc', 'carbon', 'electric'] }, { key: 'tags', type: 'multiselect', options: [] }] };
    const runList = async (rule, row) => (await compileDerive(listTable, { rules: [rule] }).run([row], {}, { explain: true }));
    const keywords = { id: 'dr_feat0001', kind: 'keywords', target: 'features', from: 'description', cases: [
        { value: 'disc', patterns: ['\\bDISC\\b'] }, { value: 'carbon', patterns: ['\\bCARBON\\b'] }, { value: 'electric', patterns: ['\\bEBIKE\\b'] },
    ] };
    assert.deepEqual((await runList(keywords, d('TORVEL EBIKE DISC'))).rows[0].features, ['disc', 'electric']);
    assert.equal((await runList(keywords, d('BELL'))).rows[0].features, null, 'nothing matched: empty, not an empty list');

    const regex = { id: 'dr_tags0001', kind: 'regex', target: 'tags', from: 'description', patterns: ['#(\\w+)'] };
    assert.deepEqual((await runList(regex, d('VANTRO #road #gravel #road'))).rows[0].tags, ['road', 'gravel'], 'every match once; no options lists any value');

    const map = { id: 'dr_feat0002', kind: 'map', target: 'features', from: 'accessories', splitBy: '+', values: { D: 'disc', C: 'carbon', X: 'chrome' } };
    assert.deepEqual((await runList(map, { accessories: 'D+C' })).rows[0].features, ['disc', 'carbon']);
    const outside = await runList(map, { accessories: 'D+X' });
    assert.equal(outside.rows[0].features, null, 'a value that is no option does not fit the field');
    assert.match(outside.rowErrors[0][0], /not one of the field's choices/);
    assert.deepEqual(storedValue('["disc","carbon"]', 'multiselect'), ['disc', 'carbon'], 'a stored list reads back as a list');
});

test('the failures of a run are kept with their row in the run, rule, field and reason, up to the sample size', async () => {
    const { openDerive } = require('./deriveSession.mts');
    const rule = { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['\\b(\\w+)\\s?SPD\\b'] };
    const session = openDerive({ app: { id: 'app-1', userId: 'owner-1' }, model: { tables: [TABLE] }, table: { ...TABLE, derive: [rule] } });
    try {
        // Two batches: the second one's rows are rows 3 and 4 of the run.
        await session.apply([d('BIKE 11SPD'), d('BIKE XLSPD')]);
        await session.apply([d('BIKE 7SPD'), d('BIKE XXSPD')]);
        assert.equal(session.errors(), 2);
        assert.deepEqual(session.failures().map((f) => [f.row, f.rule, f.field]), [[2, 'dr_speeds01', 'speeds'], [4, 'dr_speeds01', 'speeds']]);
        assert.ok(session.failures().every((f) => typeof f.reason === 'string' && f.reason && !/XL|XX/.test(f.reason)), 'a reason names no value of the row');
    } finally { session.close(); }
    const many = Array.from({ length: 30 }, () => d('BIKE XLSPD'));
    const out = await derive([rule]).run(many, {}, { keepFailures: 5 });
    assert.deepEqual([out.errors, out.failures.length], [30, 5], 'a batch keeps no more than it is asked to');
});
