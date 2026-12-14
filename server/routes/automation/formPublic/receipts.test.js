'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, resetState, makeReq, makeRes, getForm, postUpload, uploadReq, postSubmit, submissionBody, flushAsync,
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
    const refreshed = makeRes();
    await getForm(makeReq(), refreshed);
    const other = await send(submissionBody({ nonce: body.nonce, csrf: refreshed.body.csrf }));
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

test('identical uploads have independent storage and only the uploader can claim each attachment', async () => {
    const a = makeRes(), b = makeRes();
    await postUpload(uploadReq(), a);
    await postUpload(uploadReq(), b);
    assert.equal(state.uploaded.length, 2);
    assert.notEqual(state.uploaded[0], state.uploaded[1]);
    const body = submissionBody({ nonce: 'f'.repeat(48), attachment: { kind: 'form_upload', fileId: a.body.fileId } });
    const other = makeRes();
    await postSubmit(makeReq({ body, session: { user: { id: 'colleague2', organizationId: 'org1' } } }), other);
    assert.equal(other.statusCode, 400);
    state.persistenceError = new Error('write failed');
    await assert.rejects(send(body), e => e.code === 'submit_failed');
    delete state.persistenceError;
    assert.equal(state.touched, 0);
    assert.equal(state.uploads.get(a.body.fileId).claimedAt, null);
    assert.equal((await send(body)).statusCode, 202);
    assert.ok(state.uploads.get(a.body.fileId).claimedAt);
    assert.equal(state.uploads.get(b.body.fileId).claimedAt, null);
    assert.equal(state.touched, 1);
});
