import test from 'node:test';
import assert from 'node:assert/strict';

import { collectPaths, collectRefs } from './astWalk.mjs';
import { parseExpr } from './engine.mjs';

test('collectPaths gives every path from its root, where collectRefs gives only the roots', () => {
    const ast = parseExpr('item.amount * 2 + records.t1[0].x');
    assert.deepEqual(collectPaths(ast), ['item.amount', 'records.t1.*.x']);
    assert.deepEqual([...collectRefs(ast, new Set())], ['item', 'records']);
});

test('a quoted key is kept, an index expression is walked as a path of its own', () => {
    assert.deepEqual(collectPaths(parseExpr('form["first name"] + vars.list[vars.i]')), ['form.first name', 'vars.list.*', 'vars.i']);
});

test('the paths inside calls, ternaries and list bodies are found', () => {
    const ast = parseExpr('sum(map(records.orders, it.total)) > 0 ? item.status : "none"');
    assert.deepEqual(collectPaths(ast).sort(), ['it.total', 'item.status', 'records.orders']);
});
