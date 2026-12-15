/**
 * OneDrive "New file" / "File changed" decided from the delta feed
 * (pollers/msGraphDrive.mts).
 *
 * Pins: the first tick anchors at token=latest and fires nothing; a file
 * created after the anchor fires once, its later edits never again; an edit of
 * an older file, a folder, a deleted item or an item without createdDateTime
 * does not fire as new; pages are followed to the delta link; a stored link
 * that is not Graph's is never followed (the bearer goes with it); an expired
 * token (410) re-anchors and keeps the ids that fired; file.changed fires once
 * per changed file whether or not a Graph subscription is live; a row whose
 * Graph subscription was never created still fires file.new (the polling path).
 *
 * Graph is a fake graphFetch handed in through ctx.
 *
 * Run: cd server && node --test automation/triggerBus/pollers/msGraphDrive.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { createMsGraphDrivePollers, parseDriveCursor, GRAPH_BASE } = require('./msGraphDrive.mts');

const MS = { oauthProvider: 'microsoft', accessToken: 'ms-at' };
const link = (token) => `${GRAPH_BASE}/me/drive/root/delta?token=${token}`;
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const file = (id, createdAgoMs, extra = {}) => ({ id, name: `${id}.pdf`, file: { mimeType: 'application/pdf' }, size: 10, createdDateTime: iso(createdAgoMs), lastModifiedDateTime: iso(0), webUrl: `https://x/${id}`, parentReference: { driveId: 'd1' }, ...extra });

function harness({ pages = {}, session = MS } = {}) {
    const updates = [];
    const asked = [];
    const pollers = createMsGraphDrivePollers({
        store: () => ({ updateSubscription: async (id, patch) => { updates.push({ id, patch }); } }),
        microsoftSession: async () => session,
        msGraphClient: () => ({
            graphFetch: async (path, s) => {
                assert.strictEqual(s, session, 'Graph gets the Microsoft session');
                asked.push(path);
                const answer = typeof pages === 'function' ? pages(path) : pages[path];
                if (answer instanceof Error) throw answer;
                if (!answer) throw Object.assign(new Error('no page'), { graphStatus: 404 });
                return answer;
            },
        }),
    });
    return { pollers, updates, asked };
}

/** A stored cursor anchored `anchorAgoMs` ago, reading link `l`. */
const cursorOf = (l, anchorAgoMs, fired = {}) => JSON.stringify({ l, a: iso(anchorAgoMs), fired });

test('the first tick anchors at token=latest and fires nothing', async () => {
    const { pollers, updates, asked } = harness({
        pages: (p) => (p.startsWith('/me/drive/root/delta?token=latest') ? { value: [file('old', 1000)], '@odata.deltaLink': link('A') } : null),
    });
    const events = await pollers['file.new']({ id: 's1', userId: 'u1', lastCursor: null }, {});
    assert.deepStrictEqual(events, []);
    assert.match(asked[0], /^\/me\/drive\/root\/delta\?token=latest&\$select=/);
    const stored = parseDriveCursor(updates[0].patch.lastCursor);
    assert.strictEqual(stored.l, link('A'));
    assert.deepStrictEqual(stored.fired, {});
});

test('a file created after the anchor fires once; its later edit does not fire again', async () => {
    const sub = { id: 's1', userId: 'u1', lastCursor: cursorOf(link('A'), 60_000), externalRef: 'graph-1' };
    const first = harness({ pages: { [link('A')]: { value: [file('new1', 1000)], '@odata.deltaLink': link('B') } } });
    const events = await first.pollers['file.new'](sub, {});
    assert.strictEqual(events.length, 1);
    assert.deepStrictEqual(
        { changeType: events[0].changeType, id: events[0].resourceData.id, name: events[0].name, subscriptionId: events[0].subscriptionId },
        { changeType: 'created', id: 'new1', name: 'new1.pdf', subscriptionId: 'graph-1' },
    );
    const next = first.updates.at(-1).patch.lastCursor;
    assert.strictEqual(parseDriveCursor(next).l, link('B'));
    assert.ok(parseDriveCursor(next).fired.new1, 'the id that fired is kept');

    // Edited a minute later: the same id is a new delta row, but it already fired.
    const second = harness({ pages: { [link('B')]: { value: [file('new1', 1000, { lastModifiedDateTime: iso(0) })], '@odata.deltaLink': link('C') } } });
    assert.deepStrictEqual(await second.pollers['file.new']({ ...sub, lastCursor: next }, {}), []);
});

test('an edit of an older file, a folder, a deleted item or one without createdDateTime does not fire as new', async () => {
    const sub = { id: 's1', userId: 'u1', lastCursor: cursorOf(link('A'), 60_000) };
    const { pollers } = harness({
        pages: {
            [link('A')]: {
                value: [
                    file('edited-old', 10 * 60_000), // created before the anchor
                    { id: 'folder1', name: 'New folder', folder: { childCount: 0 }, createdDateTime: iso(1000) },
                    file('gone', 1000, { deleted: { state: 'deleted' } }),
                    file('nodate', 1000, { createdDateTime: undefined }),
                    file('ancient', 3 * 24 * 60 * 60_000),
                ],
                '@odata.deltaLink': link('B'),
            },
        },
    });
    assert.deepStrictEqual(await pollers['file.new'](sub, {}), []);
});

test('pages are followed to the delta link, which becomes the cursor', async () => {
    const sub = { id: 's1', userId: 'u1', lastCursor: cursorOf(link('A'), 60_000) };
    const { pollers, updates, asked } = harness({
        pages: {
            [link('A')]: { value: [file('p1', 1000)], '@odata.nextLink': link('A2') },
            [link('A2')]: { value: [file('p2', 1000)], '@odata.deltaLink': link('B') },
        },
    });
    const events = await pollers['file.new'](sub, {});
    assert.deepStrictEqual(events.map((e) => e.resourceData.id), ['p1', 'p2']);
    assert.deepStrictEqual(asked, [link('A'), link('A2')]);
    assert.strictEqual(parseDriveCursor(updates.at(-1).patch.lastCursor).l, link('B'));
});

test('a stored link that is not a Graph v1.0 URL is never followed: the trigger re-anchors', async () => {
    const sub = { id: 's1', userId: 'u1', lastCursor: cursorOf('https://attacker.example/delta', 60_000) };
    const { pollers, asked } = harness({
        pages: (p) => (p.startsWith('/me/drive/root/delta?token=latest') ? { value: [], '@odata.deltaLink': link('A') } : null),
    });
    assert.deepStrictEqual(await pollers['file.new'](sub, {}), []);
    assert.ok(asked.every((p) => !p.includes('attacker')), 'the foreign link is not asked');
});

test('an expired delta token (410) re-anchors, fires nothing and keeps the ids that fired', async () => {
    const fired = { kept: Date.now() - 1000 };
    const sub = { id: 's1', userId: 'u1', lastCursor: cursorOf(link('A'), 60_000, fired) };
    const { pollers, updates } = harness({
        pages: (p) => {
            if (p === link('A')) return Object.assign(new Error('resyncRequired'), { graphStatus: 410 });
            if (p.startsWith('/me/drive/root/delta?token=latest')) return { value: [], '@odata.deltaLink': link('R') };
            return null;
        },
    });
    assert.deepStrictEqual(await pollers['file.new'](sub, {}), []);
    const stored = parseDriveCursor(updates.at(-1).patch.lastCursor);
    assert.strictEqual(stored.l, link('R'));
    assert.ok(stored.fired.kept);
});

test('another Graph refusal throws with the status only, so the polling pass escalates it', async () => {
    const sub = { id: 's1', userId: 'u1', lastCursor: cursorOf(link('A'), 60_000) };
    const { pollers } = harness({ pages: { [link('A')]: Object.assign(new Error('Access denied for someone@example.com'), { graphStatus: 403 }) } });
    await assert.rejects(() => pollers['file.new'](sub, {}), (e) => e.message === 'Microsoft Graph could not read the OneDrive changes (HTTP 403).');
});

test('no Microsoft connection throws the reconnect text', async () => {
    const { pollers } = harness({ session: null });
    await assert.rejects(() => pollers['file.new']({ id: 's1', userId: 'u1' }, {}), /connect Microsoft/);
});

test('file.changed fires once per changed file, with or without a live Graph subscription (the push only makes the row due)', async () => {
    const pages = { [link('A')]: { value: [file('x', 10 * 60_000), { id: 'f', folder: {} }, file('y', 1000), file('z', 1000, { deleted: {} })], '@odata.deltaLink': link('B') } };
    for (const sub of [
        { id: 's1', userId: 'u1', externalRef: 'graph-1', lastCursor: cursorOf(link('A'), 60_000) },
        { id: 's2', userId: 'u1', externalRef: null, lastCursor: cursorOf(link('A'), 60_000) },
    ]) {
        const { pollers, updates } = harness({ pages });
        const events = await pollers['file.changed'](sub, {});
        assert.deepStrictEqual(events.map((e) => [e.changeType, e.resourceData.id, e.name]), [['updated', 'x', 'x.pdf'], ['updated', 'y', 'y.pdf']], sub.id);
        assert.strictEqual(parseDriveCursor(updates.at(-1).patch.lastCursor).l, link('B'), 'the cursor moves, so the next tick does not fire them again');
    }
});

test('file.new keeps firing when the Graph subscription was refused (no externalRef): the polling path', async () => {
    const refused = { id: 's1', userId: 'u1', eventType: 'file.new', externalRef: null, expiresAt: null, lastCursor: cursorOf(link('A'), 60_000) };
    const { pollers } = harness({ pages: { [link('A')]: { value: [file('n', 1000)], '@odata.deltaLink': link('B') } } });
    const events = await pollers['file.new'](refused, {});
    assert.deepStrictEqual(events.map((e) => [e.resourceData.id, e.subscriptionId]), [['n', null]]);
});

test('an item on two delta pages is delivered once with the latest state, and a final tombstone suppresses it', async () => {
    const pages = {
        [link('A')]: { value: [file('keep', 1000), file('gone', 1000)], '@odata.nextLink': link('B') },
        [link('B')]: { value: [file('keep', 1000, { name: 'renamed.pdf' }), { id: 'gone', deleted: {} }], '@odata.deltaLink': link('C') },
    };
    for (const kind of ['file.new', 'file.changed']) {
        const { pollers } = harness({ pages });
        const events = await pollers[kind]({ id: 'd', userId: 'u', lastCursor: cursorOf(link('A'), 60_000) }, {});
        assert.deepEqual(events.map(e => e.name), ['renamed.pdf']);
    }
});

test('a partial, invalid or cyclic OneDrive continuation leaves the previous cursor intact', async () => {
    for (const next of [{}, { '@odata.nextLink': link('A') }, { '@odata.deltaLink': link('A') }, { '@odata.nextLink': 'broken' }]) {
        const { pollers, updates } = harness({ pages: { [link('A')]: { value: [file('keep', 1000)], ...next } } });
        await assert.rejects(pollers['file.changed']({ id: 'd', userId: 'u', lastCursor: cursorOf(link('A'), 60_000) }, {}));
        assert.deepEqual(updates, []);
    }
});
