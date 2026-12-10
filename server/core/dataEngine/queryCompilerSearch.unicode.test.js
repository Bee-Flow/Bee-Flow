/**
 * The `search` operator with text outside ASCII:
 *  - a value in a script without letter case is a filter, never "no filter";
 *  - the contains fallback binds a word with a letter outside ASCII as it was
 *    typed: SQLite's LIKE folds only ASCII case, so a lower-cased "école" would
 *    miss a row holding "École". An all-ASCII word stays lower case.
 * The engines part runs the SQLite case on better-sqlite3.
 *
 * Run: cd server && node --test core/dataEngine/queryCompilerSearch.unicode.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const qc = require('./queryCompiler');
const { ddlForTable } = require('./dataModel/ddl');
const { APP_ENGINES } = require('../../testUtils/appEngines');

const TABLE = {
    id: 'tbl_people',
    key: 'people',
    fields: [{ id: 'fld_name', key: 'name', type: 'text' }],
};
const ALL = { where: '1=1', params: [] };

const where = (filters, dialect) => {
    const { sql, params } = qc.compileRecordCount(TABLE, { filters, dialect }, ALL);
    return { sql: sql.slice(sql.indexOf('WHERE')), params };
};

test('a search in a script without case filters on its words', () => {
    for (const dialect of ['sqlite', 'pg']) {
        const w = where([{ field: 'name', op: 'search', value: '東京' }], dialect);
        assert.notEqual(w.sql, 'WHERE (1=1) AND 1=1', dialect);
        assert.deepEqual(w.params, ['%東京%'], dialect);
    }
});

test('the contains fallback binds non-ASCII words as typed and ASCII words in lower case', () => {
    const w = where([{ field: 'name', op: 'search', value: 'École Torvel' }], 'sqlite');
    assert.deepEqual(w.params, ['%École%', '%torvel%']);
});

for (const [name, make] of APP_ENGINES) {
    test(`${name}: search finds the rows contains finds, accents and case included`, async () => {
        const engine = make();
        try {
            await engine.exec(ddlForTable(TABLE, { dialect: engine.dialect }));
            for (const [id, value] of [['r1', 'École du Nord'], ['r2', 'ÖZTÜRK BV'], ['r3', 'Öztürk Bakkal'], ['r4', '東京 office'], ['r5', 'Torvel']]) {
                const ins = qc.compileInsert(TABLE, { name: value }, { createdBy: 'u1', orgId: 'o1', dialect: engine.dialect, id });
                await engine.query(ins.sql, ins.params);
            }
            const ids = async (op, value) => {
                const q = qc.compileRecordList(TABLE, { filters: [{ field: 'name', op, value }], limit: 50, dialect: engine.dialect }, ALL);
                return (await engine.query(q.sql, q.params)).rows.map((r) => r.id).sort();
            };
            for (const value of ['École', 'Öztürk', '東京', 'torvel']) {
                const found = await ids('search', value);
                assert.deepEqual(found, await ids('contains', value), value);
                assert.ok(found.length > 0, value);
            }
            assert.deepEqual(await ids('search', '大阪'), []);
        } finally {
            await engine.close();
        }
    });
}
