/**
 * What an AI step and a chat agent are told about a table now: derived columns and where
 * they come from, the table a relation points at, no stored value of a cached profile, and the
 * guidance on find_values, aggregate and derived values. Targets are stand-ins; the
 * description path never reads a table (only the cached profile).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/actionExecutor/aiTableLookup.describe.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { buildTableLookupTools } = require('./aiTableLookup.mts');
const { describeGrantedTable, toolDefinitionFor } = require('../../core/tools/datatableToolDefs');

const BIKES = {
    id: 'tbl_bikes', key: 'bikes', name: 'Bikes',
    fields: [
        { id: 'k1', key: 'description', type: 'text', fulltext: true },
        { id: 'k2', key: 'gears', type: 'number' },
        { id: 'k3', key: 'color', type: 'text' },
        { id: 'k4', key: 'brand', type: 'relation', relation: { table: 'tbl_brands' } },
    ],
};
const BRANDS = { id: 'tbl_brands', key: 'brands', name: 'Brands', fields: [{ id: 'b1', key: 'name', type: 'text' }] };
const ALL = { where: '1=1', params: [] };
const PROFILE = { rows: 9, computedAt: 'x', columns: { color: { fill: 1, filled: 9, distinct: 2, top: [{ value: 'red', count: 5 }, { value: 'blue', count: 4 }], complete: true } } };

function fakeTarget(modes) {
    return {
        table: { id: 'tbl_bikes', name: 'Bikes' },
        tableMeta: BIKES, accessFilter: ALL, dialect: 'sqlite',
        columns: BIKES.fields.map((f) => f.key),
        query: async () => { throw new Error('the description path read the table'); },
        related: { brand: { tableMeta: BRANDS, accessFilter: ALL, name: 'Brands' } },
        derived: { gears: { kind: 'regex', from: 'description' } },
        profile: async (mode) => { modes.push(mode); return { profile: PROFILE }; },
    };
}

test('an AI step is told derived provenance, relation targets, cached values and the guidance', async () => {
    const modes = [];
    const out = await buildTableLookupTools({ id: 'app-1', userId: 'o' }, { tables: [BIKES, BRANDS] }, { lookupTables: ['tbl_bikes'] }, { role: 'owner' },
        { targetFor: async () => fakeTarget(modes) });
    assert.deepStrictEqual(modes, ['cached']);
    const line = out.promptLine;
    assert.match(line, /gears \(number\) — derived: taken out of description by a pattern/);
    assert.match(line, /brand \(relation to Brands, filter with brand\.<its column>\)/);
    assert.match(line, /color \(text\)/);
    assert.doesNotMatch(line, /\bred\b|\bblue\b/, 'stored text values stay out of the unscanned prompt');
    assert.match(line, /call find_values/);
    assert.match(line, /may miss rows/);
    const params = out.tools[0].def.function.parameters.properties;
    assert.ok(params.find_values && params.aggregate && params.describe);
});

test('a chat agent\'s table line uses the cached profile and the tool says how to use the ops', async () => {
    const modes = [];
    const deps = { appTableTargetForAsker: async () => ({ table: { id: 'app-1/tbl_bikes', name: 'App › Bikes', description: '' }, target: fakeTarget(modes), orgId: 'org-1' }) };
    const described = await describeGrantedTable('app-1/tbl_bikes', { columns: '*', scope: 'all' }, { userId: 'u' }, deps);
    assert.deepStrictEqual(modes, ['cached']);
    const def = toolDefinitionFor([described.table]);
    assert.match(def.function.description, /color \(text\)/);
    assert.doesNotMatch(def.function.description, /\bred\b|\bblue\b/, 'stored text values stay out of the unscanned tool description');
    assert.match(def.function.description, /call find_values/);
    assert.match(def.function.description, /<relation>\.<column> in a filter/);
});
