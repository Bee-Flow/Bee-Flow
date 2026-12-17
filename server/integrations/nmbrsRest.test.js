/**
 * NMBRS REST reads (nmbrsRest.mts): a 429 is retried with Retry-After and then
 * gives up with the rate-limit message. The transport is scripted, nothing sleeps.
 */

const test = require('node:test');
const assert = require('node:assert');

const { nmbrsTransport } = require('./nmbrsTransport.mts');
const rest = require('./nmbrsRest.mts');

const CREDS = { token: 'access-token', subscriptionKey: 'sub-key' };

let calls = [];
let sleeps = [];
function script(responses) {
    calls = [];
    sleeps = [];
    rest.rateLimit.sleep = async (ms) => { sleeps.push(ms); };
    nmbrsTransport.fetch = async (url) => {
        calls.push(url);
        const r = responses[calls.length - 1];
        if (r === undefined) throw new Error(`Unexpected upstream request #${calls.length}`);
        return {
            ok: (r.status || 200) < 400,
            status: r.status || 200,
            headers: { get: (name) => (r.headers || {})[name.toLowerCase()] ?? null },
            json: async () => r.json,
            text: async () => r.text ?? JSON.stringify(r.json ?? {}),
        };
    };
}

test('a 429 is retried after the Retry-After wait, then the data is returned', async () => {
    script([{ status: 429, headers: { 'retry-after': '2' } }, { json: { data: [{ id: 1 }] } }]);
    const body = await rest.restGet(CREDS, 'debtors');
    assert.deepStrictEqual(rest.restRows(body), [{ id: 1 }]);
    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(sleeps, [2000]);
});

test('without Retry-After the wait doubles, and a long Retry-After is capped', async () => {
    script([{ status: 429 }, { status: 429 }, { status: 429, headers: { 'retry-after': '600' } }, { json: { data: [] } }]);
    await rest.restGet(CREDS, 'debtors');
    assert.deepStrictEqual(sleeps, [rest.rateLimit.defaultWaitMs, rest.rateLimit.defaultWaitMs * 2, rest.rateLimit.maxWaitMs]);
});

test('after the last retry the rate-limit message is thrown', async () => {
    script([{ status: 429 }, { status: 429 }, { status: 429 }, { status: 429 }]);
    await assert.rejects(rest.restGet(CREDS, 'debtors'), /rate limit reached/);
    assert.strictEqual(calls.length, rest.rateLimit.maxRetries + 1);
});

test('another error status is not retried', async () => {
    script([{ status: 403, text: '' }]);
    await assert.rejects(rest.restGet(CREDS, 'debtors'), /lacks rights/);
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(sleeps, []);
});

test('the document read retries a 429 too', async () => {
    script([{ status: 429 }, { status: 202, text: '' }]);
    const answer = await rest.restGetText(CREDS, 'documents/t1');
    assert.strictEqual(answer.status, 202);
    assert.strictEqual(calls.length, 2);
});

function page(number, total = 2, data = [{ id: number }]) {
    return { json: { pagination: { pageNumber: number, totalPages: total }, data } };
}

test('a transient list failure retries only the affected upstream page with bounded backoff', async () => {
    script([page(1), { status: 503 }, { status: 502 }, page(2)]);
    assert.deepStrictEqual(await rest.restGetAll(CREDS, 'debtors'), [{ id: 1 }, { id: 2 }]);
    assert.deepStrictEqual(calls.map(url => new URL(url).searchParams.get('pageNumber')), ['1', '2', '2', '2']);
    assert.deepStrictEqual(sleeps, [rest.rateLimit.defaultWaitMs, rest.rateLimit.defaultWaitMs * 2]);
    script([page(1), ...Array.from({ length: 4 }, () => ({ status: 504 }))]);
    await assert.rejects(rest.restGetAll(CREDS, 'debtors'));
    assert.strictEqual(calls.length, 2 + rest.rateLimit.maxRetries);
});

test('rejects gaps, changed metadata, repeated pages and a list that exceeds the existing budget', async () => {
    for (const second of [page(1), page(2, 3), page(2, 2, []), page(2, 2, [{ id: 1 }]), { json: { data: [] } }]) {
        script([page(1), second]);
        await assert.rejects(rest.restGetAll(CREDS, 'debtors'), /NMBRS returned/);
    }
    script([page(1)]);
    await assert.rejects(rest.restGetAll(CREDS, 'debtors', null, 1), /longer than/);
    assert.strictEqual(calls.length, 1);
});
