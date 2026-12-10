/**
 * The word feedback of an empty search (tableLookupWords.mts) on the real engines:
 * a table that names things in English, searched with Dutch words, answers per
 * word how many rows it finds alone and the words common in rows with the best one.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/tableLookupWords.engines.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const qc = require('./queryCompiler');
const L = require('./tableLookup.mts');
const { ddlForTable } = require('./dataModel/ddl');
const { fulltextCreateDdl } = require('./dataModel/fulltext.mts');
const { APP_ENGINES } = require('../../testUtils/appEngines');

const ITEMS = {
    id: 'tbl_items1',
    key: 'items',
    fields: [
        { id: 'fld_desc', key: 'description', type: 'text', fulltext: true },
        { id: 'fld_secret', key: 'secret', type: 'text' },
        { id: 'fld_price', key: 'price', type: 'number' },
    ],
};
const ALL = { where: '1=1', params: [] };
const MINE = { where: '"created_by" = ?', params: ['user-1'] };

function description(i) {
    if (i % 4 === 0) return `TORVEL 7QX${1000 + i} LOAD DISCONNECTOR 7QX IU ${16 + (i % 3)} A`;
    if (i % 4 === 1) return `TORVEL 5RB${1000 + i} CIRCUIT BREAKER CURVE C ${10 + (i % 4)} A`;
    return `VANTRO ${i} CABLE GLAND M20 GREY`;
}

async function seed(engine) {
    const dialect = engine.dialect;
    await engine.exec(ddlForTable(ITEMS, { dialect }));
    const f = ITEMS.fields[0];
    for (const s of fulltextCreateDdl({ tableId: ITEMS.id, tableKey: ITEMS.key, fieldId: f.id, fieldKey: f.key, dialect })) await engine.exec(s);
    await engine.exec('BEGIN');
    for (let i = 0; i < 400; i++) {
        const ins = qc.compileInsert(ITEMS, { description: description(i), secret: `HIDDEN${i}`, price: i },
            { createdBy: i < 40 ? 'user-1' : 'user-2', orgId: 'org-1', dialect, id: `r${i}` });
        await engine.query(ins.sql, ins.params);
    }
    await engine.exec('COMMIT');
}

function targetFor(engine, access = ALL) {
    return {
        table: { id: ITEMS.id, name: 'Items' },
        tableMeta: ITEMS,
        accessFilter: access,
        dialect: engine.dialect,
        columns: ['description', 'price'],
        query: (sql, params) => engine.query(sql, params),
    };
}

const CAPS = L.stepLookupCaps();
const wordNote = (output) => (output.notes || []).find((n) => n.startsWith('No row holds all of the words'));

for (const [name, make] of APP_ENGINES) {
    test(`${name}: an empty word search answers each word alone and the words of its rows`, async (t) => {
        const engine = make();
        try {
            await seed(engine);

            await t.test('the words alone and the common words in rows with the matching one', async () => {
                const { output } = await L.lookup(targetFor(engine), { search: 'TORVEL LASTSCHEIDER' }, CAPS);
                assert.strictEqual(output.returned, 0);
                const note = wordNote(output);
                assert.ok(note, JSON.stringify(output.notes));
                assert.match(note, /Alone: "torvel" 200 rows, "lastscheider" 0\./);
                assert.match(note, /Words that often occur in rows with "torvel": /);
                for (const w of ['LOAD (100)', 'DISCONNECTOR (100)', 'CIRCUIT (100)', 'BREAKER (100)']) assert.ok(note.includes(w), `${w} in ${note}`);
                assert.ok(!note.includes('TORVEL ('), 'the search word itself is not suggested');
                assert.ok(!/\b1[0-9] \(|\bIU \(|\bA \(/.test(note), 'numbers and short words are left out');
                assert.ok(!note.includes('7QX1'), 'a code that occurs once is not among the common words');
                assert.ok(!note.includes('HIDDEN'), 'a column outside the readable ones is never read');
                assert.match(note, /another language: search again with words from this list\.$/);
            });

            await t.test('the counts and the sample stay inside the access filter', async () => {
                const { output } = await L.lookup(targetFor(engine, MINE), { search: 'VANTRO LASTSCHEIDER' }, CAPS);
                // user-1 owns r0..r39: VANTRO is i % 4 in {2, 3}, 20 of them.
                assert.match(wordNote(output), /Alone: "vantro" 20 rows, "lastscheider" 0\./);
                assert.match(wordNote(output), /GLAND \(20\)/);
            });

            await t.test('the other filters of the lookup apply to the words alone', async () => {
                const { output } = await L.lookup(targetFor(engine), {
                    search: 'TORVEL LASTSCHEIDER', filters: [{ field: 'price', op: 'lt', value: 8 }],
                }, CAPS);
                // i < 8 with i % 4 in {0, 1}: 0, 1, 4, 5.
                assert.match(wordNote(output), /Alone: "torvel" 4 rows, "lastscheider" 0\./);
            });
        } finally {
            await engine.close();
        }
    });
}
