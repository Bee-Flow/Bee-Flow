// @typecheck strict
'use strict';

/**
 * Who wrote each row a write puts into a project-shared thread (./sharedThreadWrite.mts). The store-level cases
 * (an editor's turn, the owner's, a rewrite, appending and rewriting) are in ./sharedWrite.test.js; these are the
 * edges of the author rule itself.
 *
 * Run: cd server && node --test stores/agent/sharedThreadWrite.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { writerOf, withThreadAuthors } = require('./sharedThreadWrite.mts');

test('the rows a member adds are theirs; the owner\'s, and a write without a caller, are the owner\'s (null)', () => {
    assert.equal(writerOf('bob', 'alice'), 'bob');
    assert.equal(writerOf('alice', 'alice'), null);
    assert.equal(writerOf(null, 'alice'), null);
    assert.equal(writerOf(undefined, 'alice'), null);
    assert.equal(writerOf('', 'alice'), null);
});

test('without a stored copy every row is the writer\'s, and the caller\'s objects are left as they were', () => {
    const mine = { id: 'm1', role: 'user', content: 'hi', authorUserId: 'alice', author_user_id: 'carol' };
    const out = withThreadAuthors([mine, { role: 'assistant', content: 'ok' }], null, 'bob');
    assert.deepEqual(out, [
        { id: 'm1', role: 'user', content: 'hi', authorUserId: 'bob' },
        { role: 'assistant', content: 'ok', authorUserId: 'bob' },
    ]);
    assert.equal(mine.authorUserId, 'alice', 'the input is not changed');
});

test('a stored row keeps its stored author, also when that is the owner (none)', () => {
    const stored = [{ id: 's1', authorUserId: 'carol' }, { id: 's2' }];
    const out = withThreadAuthors([{ id: 's1' }, { id: 's2', authorUserId: 'bob' }, { id: 'n1' }], stored, null);
    assert.deepEqual(out, [{ id: 's1', authorUserId: 'carol' }, { id: 's2' }, { id: 'n1' }]);
});

test('a row that is no object passes as it is', () => {
    assert.deepEqual(withThreadAuthors([null, 'x'], [], 'bob'), [null, 'x']);
});
