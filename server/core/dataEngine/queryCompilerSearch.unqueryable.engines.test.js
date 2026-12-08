/**
 * The search group next to columns the compiler cannot read: a read-time
 * computed field, a lookup, a rollup or a many relation. A grid search box
 * hands every text column it shows; those without a column are left out of the
 * search instead of failing the whole read, on both engines. A search that
 * names only such fields, or an unknown field, still fails.
 *
 * Run: cd server && node --test core/dataEngine/queryCompilerSearch.unqueryable.engines.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const qc = require('./queryCompiler');
const { ddlForTable } = require('./dataModel/ddl');
const { APP_ENGINES } = require('../../testUtils/appEngines');

const PEOPLE = {
    id: 'tbl_people',
    key: 'people',
    fields: [
        { id: 'fld_first', key: 'first', type: 'text' },
        { id: 'fld_last', key: 'last', type: 'text' },
        { id: 'fld_full', key: 'full_name', type: 'computed', computed: { expr: 'first & " " & last' } },
        { id: 'fld_surname', key: 'surname', type: 'computed', computed: { expr: 'last', stored: true, returns: 'text' } },
        { id: 'fld_orgname', key: 'org_name', type: 'lookup', lookup: { via: 'org', field: 'name' } },
        { id: 'fld_count', key: 'deal_count', type: 'rollup', rollup: { via: 'deals', fn: 'count' } },
        { id: 'fld_tags', key: 'tags', type: 'relation', relation: { table: 'tbl_tag', many: true } },
    ],
};
const ALL = { where: '1=1', params: [] };
const ROWS = [['p1', 'Ann', 'Baker'], ['p2', 'Bob', 'Annesley'], ['p3', 'Cid', 'Cole']];

async function setUp(engine) {
    await engine.exec(ddlForTable(PEOPLE, { dialect: engine.dialect }));
    for (const [id, first, last] of ROWS) {
        const ins = qc.compileInsert(PEOPLE, { first, last, surname: last }, { createdBy: 'u1', orgId: 'o1', dialect: engine.dialect, id });
        await engine.query(ins.sql, ins.params);
    }
}

const ids = async (engine, search) => {
    const c = qc.compileRecordList(PEOPLE, { search, limit: 50, dialect: engine.dialect }, ALL);
    const { rows } = await engine.query(c.sql, c.params);
    return rows.map((r) => r.id).sort();
};

for (const [name, make] of APP_ENGINES) {
    test(`${name}: a search leaves out the fields without a column and searches the rest`, async () => {
        const engine = make();
        try {
            await setUp(engine);
            const fields = ['first', 'full_name', 'org_name', 'deal_count', 'tags', 'last'];
            assert.deepStrictEqual(await ids(engine, { value: 'ann', fields }), ['p1', 'p2']);
            assert.deepStrictEqual(await ids(engine, { value: 'c', fields: ['full_name', 'surname'] }), ['p3']);
        } finally {
            await engine.close();
        }
    });
}

test('a search over only fields without a column, or over an unknown field, still fails', () => {
    const list = (search) => qc.compileRecordList(PEOPLE, { search, limit: 50, dialect: 'sqlite' }, ALL);
    assert.throws(() => list({ value: 'a', fields: ['full_name'] }), /read-time computed field/);
    assert.throws(() => list({ value: 'a', fields: ['org_name', 'tags'] }), /lookup field/);
    assert.throws(() => list({ value: 'a', fields: ['first', 'nope'] }), /unknown field: nope/);
});
