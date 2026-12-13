'use strict';

/** The declarations a react_block is checked against (./envTypes.mts). */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { reactBlockEnvTypes } = require('./envTypes.mts');

const MODEL = { tables: [{ id: 'tbl_orders01', key: 'orders', fields: [
    { key: 'name', type: 'text' },
    { key: 'amount', type: 'number', access: { read: ['finance'] } },
    { key: 'paid', type: 'bool' },
    { key: 'tags', type: 'multiselect' },
    { key: 'meta', type: 'json' },
] }] };

test('each input is typed from its binding, rows from the data model', () => {
    const text = reactBlockEnvTypes({
        inputs: {
            title: { kind: 'static', value: 'Orders' },
            rate: { kind: 'static', value: 3 },
            rows: { kind: 'records', tableId: 'tbl_orders01' },
            one: { kind: 'record', tableId: 'tbl_orders01' },
            picked: { kind: 'record', tableId: 'tbl_orders01', path: 'name' },
            expr: { kind: 'formula', expr: 'vars.x' },
            unknownTable: { kind: 'records', tableId: 'tbl_gone' },
        },
        events: { pick: 'act_1', later: null },
        dataModel: MODEL,
    });
    assert.match(text, /interface BfRow_orders \{\n {4}id: string;\n {4}name: string \| null;\n {4}amount\?: number \| null;\n {4}paid: boolean \| null;\n {4}tags: string\[\] \| null;\n {4}meta: BfJson \| null;\n {4}created_at\?: string \| null;\n {4}updated_at\?: string \| null;\n\}/);
    assert.match(text, /type BlockEventName = "later" \| "pick";/);
    for (const line of [
        'title: string;', 'rate: number;', 'rows: BfRow_orders[] | null;', 'one: BfRow_orders | null;',
        'picked: BfJson;', 'expr: BfJson;', 'unknownTable: BfJson[] | null;',
        'emit: (event: BlockEventName, value?: BfJson) => Promise<{ ok: boolean }>;',
    ]) assert.ok(text.includes(`    ${line}`), `${line}\n${text}`);
});

test('a block without events can emit nothing, and a table the inputs do not read gets no row type', () => {
    const text = reactBlockEnvTypes({ inputs: {}, events: {}, dataModel: MODEL });
    assert.match(text, /type BlockEventName = never;/);
    assert.doesNotMatch(text, /BfRow_/);
});
