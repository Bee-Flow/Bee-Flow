'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, resetState, makeReq, makeRes, postSubmit, submissionBody, flushAsync,
    startSession, awaitingRun, PAGE_2, getSession, postSession, putRun,
} = require('./formPublic.testkit');

beforeEach(resetState);

async function send(body) {
    const res = makeRes();
    await postSubmit(makeReq({ body }), res);
    await flushAsync();
    return res;
}

test('a lost 202 can be recovered from the same page without starting a second run', async () => {
    const body = submissionBody({ nonce: 'e'.repeat(48) });
    const first = await send(body);
    assert.equal(first.statusCode, 202);
    const again = await send(body);
    assert.equal(again.body.duplicate, true);
    assert.equal(again.body.sessionId, first.body.sessionId);
    const other = await send(submissionBody({ nonce: body.nonce }));
    assert.equal(other.body.duplicate, true);
    assert.equal(other.body.sessionId, undefined);
    assert.equal(state.executions.length, 1);
});

test('a weak legacy nonce deduplicates without disclosing a session id', async () => {
    const body = submissionBody({ nonce: 'oldnonce' });
    await send(body);
    const again = await send(body);
    assert.deepEqual(again.body, { accepted: true, duplicate: true });
});

test('a refused file or a failed persistence attempt leaves the same nonce usable', async () => {
    const body = submissionBody({ nonce: 'a'.repeat(48) });
    const bad = await send({ ...body, attachment: { kind: 'form_upload', fileId: 'gone' } });
    assert.equal(bad.statusCode, 400);
    state.persistenceError = new Error('persistence failed');
    await assert.rejects(send(body), error => error.code === 'submit_failed');
    delete state.persistenceError;
    assert.equal((await send(body)).statusCode, 202);
    assert.equal(state.executions.length, 1);
});

test('a replay on page two is recognised even after a new page is being shown', async () => {
    const sid = await startSession();
    awaitingRun('run1', 'first', PAGE_2);
    const old = makeRes();
    await getSession(makeReq({ sid }), old);
    const body = { csrf: old.body.csrf, address: 'Dock 1', nonce: 'b'.repeat(48) };
    const first = makeRes();
    await postSession(makeReq({ sid, body }), first);
    await flushAsync();
    assert.equal(first.statusCode, 202);
    putRun('run1', 'success');
    const child = state.sessions.get(sid).runId;
    awaitingRun(child, 'next', { fields: [{ name: 'different', type: 'text', required: true }] });
    const again = makeRes();
    await postSession(makeReq({ sid, body }), again);
    assert.equal(again.body.duplicate, true);
    assert.equal(state.resumes.length, 1);
});
