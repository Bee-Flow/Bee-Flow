'use strict';

/**
 * The memo of pages that did not answer a moment ago (./failedPages.mts): what it keeps, for how long, how many,
 * and that one page is one entry however its address is spelled.
 *
 * Run: cd server && node --test core/webSearch/failedPages.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createFailedPages, failedPageTtlMs, failedPageMax } = require('./failedPages.mts');

const ENV = ['READ_URL_FAILED_PAGE_TTL_MS', 'READ_URL_FAILED_PAGE_MAX'];
afterEach(() => { for (const name of ENV) delete process.env[name]; });

const TIMEOUT = { ok: false, reason: 'timeout', detail: '12' };

/** A memo on a clock the test moves. */
function memoAt(start = 1000) {
    const clock = { now: start };
    return { clock, memo: createFailedPages({ now: () => clock.now }) };
}

test('a page whose fetch timed out, broke off or could not connect is remembered; what the address or the page is, is not', () => {
    const { memo } = memoAt();
    for (const reason of ['timeout', 'network', 'read']) {
        memo.remember('u1', `https://example.org/${reason}`, { ok: false, reason, detail: 'x' });
        assert.deepEqual(memo.recall('u1', `https://example.org/${reason}`), { ok: false, reason, detail: 'x' }, reason);
    }
    for (const reason of ['private', 'http', 'type', 'too_large', 'not_pdf']) {
        memo.remember('u1', `https://example.org/${reason}`, { ok: false, reason, status: 404 });
        assert.equal(memo.recall('u1', `https://example.org/${reason}`), null, reason);
    }
    assert.equal(memo.size(), 3);
});

test('one page is one entry however its address is spelled; another page of the site is another entry', () => {
    const { memo } = memoAt();
    memo.remember('u1', 'https://www.example.org/prijzen/?utm_source=x#top', TIMEOUT);
    assert.ok(memo.recall('u1', 'http://example.org/prijzen'));
    assert.ok(memo.recall('u1', 'https://example.org/prijzen/'));
    assert.equal(memo.recall('u1', 'https://example.org/prijzen?id=2'), null);
    assert.equal(memo.recall('u1', 'https://example.org/'), null);
    assert.equal(memo.recall('u1', 'not an address'), null);
    memo.remember('u1', 'not an address', TIMEOUT);
    assert.equal(memo.size(), 1);
});

test('a page is remembered for READ_URL_FAILED_PAGE_TTL_MS (three minutes unless set); 0 remembers nothing', () => {
    assert.equal(failedPageTtlMs(), 180000);
    const { memo, clock } = memoAt();
    memo.remember('u1', 'https://example.org/a', TIMEOUT);
    clock.now += 179_999;
    assert.ok(memo.recall('u1', 'https://example.org/a'));
    clock.now += 1;
    assert.equal(memo.recall('u1', 'https://example.org/a'), null, 'after the time it is tried again');
    assert.equal(memo.size(), 0);

    process.env.READ_URL_FAILED_PAGE_TTL_MS = '0';
    memo.remember('u1', 'https://example.org/b', TIMEOUT);
    assert.equal(memo.recall('u1', 'https://example.org/b'), null);
    assert.equal(memo.size(), 0);
});

test('the memo holds at most READ_URL_FAILED_PAGE_MAX pages: the oldest leaves, a page that failed again counts as new', () => {
    assert.equal(failedPageMax(), 500);
    process.env.READ_URL_FAILED_PAGE_MAX = '2';
    const { memo } = memoAt();
    memo.remember('u1', 'https://example.org/1', TIMEOUT);
    memo.remember('u1', 'https://example.org/2', TIMEOUT);
    memo.remember('u1', 'https://example.org/1', TIMEOUT);
    memo.remember('u1', 'https://example.org/3', TIMEOUT);
    assert.equal(memo.size(), 2);
    assert.equal(memo.recall('u1', 'https://example.org/2'), null);
    assert.ok(memo.recall('u1', 'https://example.org/1') && memo.recall('u1', 'https://example.org/3'));
});

test('per member: another member asks the page fresh, and without a member nothing is remembered', () => {
    const memo = createFailedPages();
    memo.remember('u1', 'https://example.org/p', TIMEOUT);
    assert.ok(memo.recall('u1', 'https://example.org/p'));
    assert.equal(memo.recall('u2', 'https://example.org/p'), null, 'another member learns nothing of what u1 asked');
    memo.remember('', 'https://example.org/q', TIMEOUT);
    assert.equal(memo.size(), 1);
    assert.equal(memo.recall('', 'https://example.org/q'), null);
});
