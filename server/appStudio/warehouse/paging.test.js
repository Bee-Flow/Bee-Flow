'use strict';

/**
 * How a load run walks the pages of a source (paging.mts): the placeholders of each request, the
 * token of the next page, where each kind stops, and maxPages.
 *
 * Run: cd server && node --test appStudio/warehouse/paging.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { pagingOf, pageRequest, nextPageToken, pageLimitReached, DEFAULT_OFFSET_PAGE_SIZE } = require('./paging.mts');

const CONN = { id: 'src_a', kind: 'rest', url: 'https://api.example.test/items?offset={offset}&limit={limit}' };
const load = (paging) => ({ target: 'tbl_raw001', strategy: 'full', key: ['id'], paging });

/** Walk a source of `total` rows to the end; answers the placeholders of every request. */
function walk(paging, total, nextOf = () => undefined) {
    const asked = [];
    let token = null;
    for (let guard = 0; guard < 1000; guard++) {
        const req = pageRequest(paging, CONN, token);
        asked.push(req.params);
        const from = paging.kind === 'offset' ? Number(req.params[paging.param]) : (Number(req.params[paging.param]) - 1) * (paging.pageSize || 0);
        const rows = Math.max(0, Math.min(paging.pageSize || DEFAULT_OFFSET_PAGE_SIZE, total - from));
        const next = nextPageToken(paging, token, rows, nextOf(token));
        if (next === null) return asked;
        token = next;
    }
    throw new Error('no end');
}

test('offset: the row offset and the page size go in their placeholders, and a short page is the last', () => {
    const paging = pagingOf(load({ kind: 'offset', param: 'offset', limitParam: 'limit', pageSize: 100 }));
    assert.deepEqual(walk(paging, 250), [{ limit: 100, offset: 0 }, { limit: 100, offset: 100 }, { limit: 100, offset: 200 }]);
    assert.equal(walk(paging, 200).length, 3, 'a full last page is followed by one empty page');
    assert.equal(pagingOf(load({ kind: 'offset', param: 'offset' })).kind, 'offset');
    assert.deepEqual(pageRequest(pagingOf(load({ kind: 'offset', param: 'offset', limitParam: 'limit' })), CONN, null).params, { limit: DEFAULT_OFFSET_PAGE_SIZE, offset: 0 });
});

test('page: the page number counts from 1; without a page size an empty page is the last', () => {
    const sized = pagingOf(load({ kind: 'page', param: 'page', pageSize: 50 }));
    assert.deepEqual(walk(sized, 120).map((p) => p.page), [1, 2, 3]);
    const bare = pagingOf(load({ kind: 'page', param: 'page' }));
    assert.equal(nextPageToken(bare, null, 30, undefined), '2');
    assert.equal(nextPageToken(bare, '2', 0, undefined), null);
});

test('cursor: the token the answer carries goes back in the placeholder; no token is the last page', () => {
    const paging = pagingOf(load({ kind: 'cursor', param: 'after', path: 'meta.next' }));
    const first = pageRequest(paging, CONN, null);
    assert.deepEqual(first.params, {}, 'the first page asks without a token');
    assert.equal(first.connector.nextPagePath, 'meta.next', 'the connector reads the token from the paging path');
    assert.deepEqual(pageRequest(paging, CONN, 'c2').params, { after: 'c2' });
    assert.equal(nextPageToken(paging, null, 100, 'c2'), 'c2');
    assert.equal(nextPageToken(paging, 'c2', 100, null), null);
    assert.equal(nextPageToken(paging, 'c2', 100, ''), null);
    assert.equal(pageRequest(pagingOf(load({ kind: 'cursor', param: 'after' })), CONN, null).connector, CONN, 'no path: the connector\'s own nextPagePath');
});

test('link: only the named query value of the next address is taken, never its host', () => {
    const paging = pagingOf(load({ kind: 'link', param: 'page', path: 'links.next' }));
    assert.equal(nextPageToken(paging, null, 100, 'https://elsewhere.example.test/items?page=3&x=1'), '3');
    assert.equal(nextPageToken(paging, null, 100, '/items?page=4'), '4', 'a relative address works too');
    assert.equal(nextPageToken(paging, '4', 100, 'https://api.example.test/items?other=1'), null, 'no value: the last page');
    assert.equal(nextPageToken(paging, '4', 100, null), null);
    assert.deepEqual(pageRequest(paging, CONN, '3').params, { page: '3' });
});

test('maxPages stops a run after that many pages; none or 0 is no limit', () => {
    assert.equal(pageLimitReached(pagingOf(load({ kind: 'page', param: 'page', maxPages: 2 })), 1), false);
    assert.equal(pageLimitReached(pagingOf(load({ kind: 'page', param: 'page', maxPages: 2 })), 2), true);
    assert.equal(pageLimitReached(pagingOf(load({ kind: 'page', param: 'page', maxPages: 0 })), 99), false);
    assert.equal(pageLimitReached(null, 99), false);
    assert.equal(pagingOf(load(undefined)), null);
    assert.deepEqual(pageRequest(null, CONN, null), { connector: CONN, params: {} });
    assert.equal(nextPageToken(null, null, 100, 'x'), null, 'a source without paging answers in one page');
});
