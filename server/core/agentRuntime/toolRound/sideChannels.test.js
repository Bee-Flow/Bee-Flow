/**
 * The turn-local citation dedup of emitSideChannels for LIVE table rows: a row
 * cited earlier in the turn loses its duplicate source chip, never its result
 * row. A batch lookup, or a second lookup in the same turn, would otherwise
 * say `returned: 3` while the model saw two rows.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/agentRuntime/toolRound/sideChannels.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { emitSideChannels } = require('./sideChannels');

function roundContext() {
    const events = [];
    return {
        events,
        rc: /** @type {any} */ ({
            onEvent: (type, data) => events.push({ type, data }),
            messageMetadata: {},
            _emailDrafts: [], _calendarDrafts: [], _linkedInDrafts: [], _mapEmbeds: [], _audioFiles: [], _generatedFiles: [], _kbSources: [], _seenChunkIds: new Set(),
        }),
    };
}

const chip = (rowId) => ({ datatableId: 'tbl-1', rowId, title: rowId, section: 'Prices', content: `code: ${rowId}` });

function lookupResult(ids) {
    return {
        _action: 'kb_sources',
        _sources: ids.map(chip),
        results: ids.map((id) => ({ row_id: id, code: id })),
        returned: ids.length,
    };
}

test('a table row cited earlier in the turn keeps its result row; only its chip is dropped', () => {
    const { rc, events } = roundContext();
    emitSideChannels(rc, /** @type {any} */ ({}), { toolName: 'datatable_query', finalToolResult: /** @type {any} */ (lookupResult(['r1', 'r2'])) });
    const second = lookupResult(['r2', 'r3']);
    emitSideChannels(rc, /** @type {any} */ ({}), { toolName: 'datatable_query', finalToolResult: /** @type {any} */ (second) });
    assert.strictEqual(second.results.length, second.returned, 'returned still counts what the model sees');
    assert.deepStrictEqual(second.results.map((r) => r.row_id), ['r2', 'r3']);
    assert.deepStrictEqual(second._sources.map((s) => s.rowId), ['r3'], 'the chip for r2 is not shown twice');
    assert.deepStrictEqual(events.filter((e) => e.type === 'kb_sources').map((e) => e.data.sources.map((s) => s.rowId)), [['r1', 'r2'], ['r3']]);
});

test('a knowledge-base chunk seen before is still dropped from the result, as before', () => {
    const { rc } = roundContext();
    const kb = () => ({ _action: 'kb_sources', _sources: [{ title: 'Doc', section: 'A', content: 'same text' }], results: [{ chunk_id: 'c1', text: 'same text' }] });
    emitSideChannels(rc, /** @type {any} */ ({}), { toolName: 'kb_search', finalToolResult: /** @type {any} */ (kb()) });
    const again = kb();
    emitSideChannels(rc, /** @type {any} */ ({}), { toolName: 'kb_search', finalToolResult: /** @type {any} */ (again) });
    assert.deepStrictEqual(again.results, []);
    assert.deepStrictEqual(again._sources, []);
});
