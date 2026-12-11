// @typecheck strict
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { shortenAtWord, compactTemplateRow, applyListTemplates } = require('./templateTools');

test('shortenAtWord cuts at a word boundary and leaves short text alone', () => {
    assert.strictEqual(shortenAtWord('short text', 240), 'short text');
    const out = shortenAtWord('alpha beta gamma delta epsilon', 18);
    assert.strictEqual(out, 'alpha beta gamma…');
    assert.strictEqual(shortenAtWord(undefined, 10), '');
});

test('a captured row reports its own screen and table counts', () => {
    const row = compactTemplateRow({ id: 'utpl_1', title: 'Starter', description: 'd', source: 'captured', version: 2, screenCount: 4, tableCount: 2 }, new Map());
    assert.deepStrictEqual([row.screens, row.tables, row.source, row.version], [4, 2, 'captured', 2]);
});

test('a built-in row takes its counts from the full definition', () => {
    const full = new Map([['b1', { id: 'b1', definition: { screens: [{}, {}] }, dataModel: { tables: [{}] } }]]);
    const row = compactTemplateRow({ id: 'b1', title: 'Built in' }, full);
    assert.deepStrictEqual([row.screens, row.tables], [2, 1]);
});

test('app_list_templates on a builder\'s turn lists what that builder sees, never the owner\'s private templates', async () => {
    /** @type {any[]} */
    const scopes = [];
    // The tool loads the registry at call time, so the stub is laid over its exports.
    Object.assign(require('../templateRegistry'), { listAvailableTemplates: async (/** @type {any} */ scope) => { scopes.push(scope); return []; } });
    await applyListTemplates({ userId: 'owner-1', actorId: 'builder-7', appId: 'app_1' });
    assert.strictEqual(scopes.at(-1).userId, 'builder-7');
    await applyListTemplates({ userId: 'owner-1', appId: 'app_1' });
    assert.strictEqual(scopes.at(-1).userId, 'owner-1', 'the owner\'s own turn lists the owner\'s');
});
