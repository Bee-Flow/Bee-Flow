'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, setClose, first, retitle, edits, saved, read, request, accepted, unchanged, event,
    script, seen, call, say, apps, OWNER,
} = require('../../../testUtils/visualBuilder');

let appId, original, api, home, path, file;
beforeEach(() => { ({ appId, original, api, home, path, file } = state()); });

test('a visual turn reads its own in-progress files, applies several tools and saves only one version', async () => {
    let during, inProgress;
    const events = await request(
        first(), call('list', 'app_code_list', {}), call('read', 'app_code_read', { path }),
        async send => {
            during = await saved();
            inProgress = await read();
            call('second', 'app_code_edit', edits('Interim', 'Final', file.fileVersion + 1))(send);
        },
        retitle(), call('end', 'app_finalize', {}),
    );
    assert.equal(during?.definitionVersion, original.definitionVersion);
    assert.deepEqual(inProgress, file);
    assert.ok(seen[3].text.includes('Interim'));
    const next = accepted(events, original);
    assert.equal(next.screens.find(s => s.id === home).name, 'Updated screen');
    const stored = await saved();
    const { definitionForViewer } = require('../../../appStudio/codePolicy.mts');
    assert.deepEqual(await definitionForViewer(stored.definition, stored.organizationId), next);
    const changed = await read();
    assert.equal(changed.fileVersion, file.fileVersion + 1);
    assert.equal(changed.origin, 'ai');
    assert.match(changed.text, /Final/);
    assert.ok(!changed.text.includes('Interim'));
});

test('a stale second edit is not covered up by a later unrelated successful tool or finalize', async () => {
    const events = await request(first(), call('stale', 'app_code_edit', edits('Interim', 'Final')), retitle(), call('finish', 'app_finalize', {}));
    await unchanged(events);
    const status = event(events, 'proposal_status')[0];
    assert.ok(status.reason);
    assert.ok(status.edits.some(s => s.index === 0 && s.name === 'app_code_edit'));
    const resumed = await request(say('I will leave this unchanged.'));
    assert.deepEqual(event(resumed, 'draft'), []);
    assert.equal((await saved()).definitionVersion, original.definitionVersion);
    assert.deepEqual(await read(), file);
});

test('correcting the failed operation on the same proposed revision can still finish', async () => {
    const events = await request(first(), call('stale', 'app_code_edit', edits('Interim', 'Try again')),
        call('fix', 'app_code_edit', edits('Interim', 'Fixed', file.fileVersion + 1)), say('Fixed.'));
    accepted(events, original);
    assert.match((await read()).text, /Fixed/);
    assert.deepEqual(event(events, 'proposal_status')[0].edits, [{ index: 1, name: 'app_code_edit' }]);
    const snapshot = await apps.getBuilderSession(appId, OWNER.id);
    assert.equal(snapshot.messages.at(-1).toolCalls[1].corrected, true);
});

test('a rejected TypeScript build after a successful edit preserves the working app', async () => {
    const broken = edits('Interim', '{unknownVariable}', file.fileVersion + 1);
    const events = await request(first(), call('bad', 'app_code_edit', broken), say('I could not finish.'));
    await unchanged(events);
});

test('repeat ladder stops the request and a partial project cannot be resumed', async () => {
    const fail = i => call('bad' + i, 'app_code_edit', edits('Interim', 'Final'));
    const events = await request(first(), fail(1), fail(2), fail(3), fail(4), fail(5));
    assert.ok(script.length > 0);
    await unchanged(events);
});

test('a concurrent manual revision wins and there is no automatic rebase or stale draft event', async () => {
    const manual = { ...original.definition, meta: { ...original.definition.meta, name: 'Manual title' } };
    const events = await request(first(), async send => {
        await apps.saveDefinition(appId, OWNER.id, manual, { expectedVersion: original.definitionVersion });
        say('The edit is ready.')(send);
    });
    assert.deepEqual(event(events, 'draft'), []);
    assert.deepEqual(event(events, 'error').map(e => e.code), ['save_conflict']);
    assert.equal((await saved()).definitionVersion, original.definitionVersion + 1);
    assert.deepEqual((await saved()).definition, manual);
    assert.deepEqual(await read(), file);
});

test('an ordinary screen title change on a visual project leaves the source untouched', async () => {
    const events = await request(retitle(), say('Title updated.'));
    const next = accepted(events, original);
    assert.equal(next.screens[0].name, 'Updated screen');
    assert.deepEqual(await read(), file);
});

test('a provider rejecting the next round cannot leave an autosaved project or a misleading success', async () => {
    const events = await request(first(), () => { throw Object.assign(new Error('Invalid model input'), { status: 400 }); });
    await unchanged(events, 'model_rejected');
    assert.match(event(events, 'error')[0].message, /unchanged|ongewijzigd/);
    const last = (await apps.getBuilderSession(appId, OWNER.id)).messages.at(-1);
    assert.ok(last.toolCalls.some(c => c.name === 'app_code_edit' && !c.ok && c.errorSaid && !c.arguments));
});

test('closing the HTTP stream while the next response is pending cannot save an earlier edit', { timeout: 30_000 }, async t => {
    const cancelled = new AbortController();
    const closed = Promise.withResolvers();
    const finished = Promise.withResolvers();
    setClose(closed.resolve);
    const save = apps.setBuilderSession;
    t.mock.method(apps, 'setBuilderSession', async (...args) => {
        const out = await save(...args);
        finished.resolve();
        return out;
    });
    script.push(first(), async send => {
        cancelled.abort();
        await closed.promise;
        say('Finished.')(send);
    });
    await assert.rejects(api.call('POST', '/api/studio-apps/builder/stream', {
        signal: cancelled.signal, user: OWNER, body: { appId, message: 'Adjust this interface.' },
    }), { name: 'AbortError' });
    await finished.promise;
    assert.equal((await saved()).definitionVersion, original.definitionVersion);
    assert.deepEqual(await read(), file);
    assert.ok(!(await apps.getBuilderSession(appId, OWNER.id)).continueToken);
});
