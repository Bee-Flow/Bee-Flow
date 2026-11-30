// @typecheck strict
/**
 * Outlook mail a person CHOSE (a category, a folder), by polling on lastModifiedDateTime.
 *
 * Pins: which filter asks for which selection; the first tick anchors at now and fires nothing; later ticks fire what
 * changed since the cursor and carries the category in the Graph filter with $orderby on the filtered property; a
 * folder is found by name (top level, then under the inbox) and a missing one says so without its name; a quote in a
 * category is doubled; a cursor of another selection starts over.
 *
 * Graph is mocked at the HTTP boundary (global fetch) under the real msGraphClient.
 *
 * Run: cd server && node --test automation/triggerBus/pollers/msGraphMailSelection.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { createMsGraphPollers, parseCursor, cursorRef, FOLDER_MISSING_TEXT } = require('./msGraphMail.mts');
const { mailSelectionOf, odataString, selectionQuery } = require('./msGraphMailSelection.mts');

const SESSION = { oauthProvider: 'microsoft', accessToken: 'ms-at', oauthScope: 'Mail.Read' };

/** @type {string[]} */
let urls = [];
/** @type {(url: string) => { status: number, body: any }} */
let answer = () => ({ status: 200, body: { value: [] } });
const realFetch = globalThis.fetch;
test.beforeEach(() => {
    urls = [];
    answer = () => ({ status: 200, body: { value: [] } });
    globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
        urls.push(decodeURIComponent(String(url)));
        const { status, body } = answer(decodeURIComponent(String(url)));
        return new Response(JSON.stringify(body), { status });
    });
});
test.afterEach(() => { globalThis.fetch = realFetch; });

function harness() {
    /** @type {{ id: string, patch: any }[]} */
    const updates = [];
    const pollers = createMsGraphPollers({
        store: () => ({ updateSubscription: async (id, patch) => { updates.push({ id, patch }); } }),
        microsoftSession: async () => /** @type {any} */ (SESSION),
        msGraphClient: () => /** @type {any} */ (require('../../../integrations/msGraphClient')),
    });
    return { poll: pollers['mail.new'], updates };
}

test('the filter names the selection: a category wins over a folder; an empty or odd name is none', () => {
    assert.deepStrictEqual(mailSelectionOf({ category: ' Bee ' }), { kind: 'category', name: 'Bee' });
    assert.deepStrictEqual(mailSelectionOf({ category: 'Bee', folder: 'X' }), { kind: 'category', name: 'Bee' });
    assert.deepStrictEqual(mailSelectionOf({ folder: 'Klantmail' }), { kind: 'folder', name: 'Klantmail' });
    assert.strictEqual(mailSelectionOf({ category: '  ' }), null);
    assert.strictEqual(mailSelectionOf({ category: 'a\u0000b' }), null);
    assert.strictEqual(mailSelectionOf({ mailbox: 'me' }), null);
    assert.strictEqual(mailSelectionOf(null), null);
});

test('a quote in a name is doubled in the Graph filter', () => {
    assert.strictEqual(odataString("O'Brien"), "'O''Brien'");
    const q = decodeURIComponent(selectionQuery({ shared: false }, { kind: 'category', name: "O'Brien & co" }, null, '2026-11-30T10:00:00Z', 25));
    assert.ok(q.includes("categories/any(c:c eq 'O''Brien & co')"), q);
});

test('the first tick of a category anchors at now and fires nothing, also when marked mail exists', async () => {
    answer = () => ({ status: 200, body: { value: [{ id: 'OLD', lastModifiedDateTime: '2026-10-01T09:00:00Z' }] } });
    const h = harness();
    const before = Date.now();
    const events = await h.poll({ id: 's1', userId: 'u1', filter: { category: 'Bee' }, lastCursor: null }, {});
    assert.deepStrictEqual(events, []);
    const stored = parseCursor(h.updates[0].patch.lastCursor);
    assert.ok(stored && Date.parse(stored.t) >= Math.floor(before / 1000) * 1000, 'anchored at now');
    assert.strictEqual(stored?.m, cursorRef({ shared: false }, { kind: 'category', name: 'Bee' }));
});

test('later ticks fire each changed mail of the category once, asking Graph on lastModifiedDateTime', async () => {
    const box = [
        { id: 'A', receivedDateTime: '2026-10-01T09:00:00Z', lastModifiedDateTime: '2026-11-30T10:00:00Z' },
        { id: 'B', receivedDateTime: '2026-11-29T09:00:00Z', lastModifiedDateTime: '2026-11-30T10:05:00Z' },
    ];
    answer = (url) => {
        const since = /lastModifiedDateTime ge (\S+?) and/.exec(url)?.[1] || '';
        return { status: 200, body: { value: box.filter(m => m.lastModifiedDateTime >= since) } };
    };
    const h = harness();
    const ref = cursorRef({ shared: false }, { kind: 'category', name: 'Bee' });
    const sub = { id: 's1', userId: 'u1', filter: { category: 'Bee' }, lastCursor: JSON.stringify({ t: '2026-11-30T09:00:00Z', ids: [], m: ref }) };
    const events = await h.poll(sub, {});
    assert.ok(urls[0].startsWith("https://graph.microsoft.com/v1.0/me/messages?$filter=lastModifiedDateTime ge 2026-11-30T09:00:00Z and categories/any(c:c eq 'Bee')&$orderby=lastModifiedDateTime asc"), urls[0]);
    assert.deepStrictEqual(events.map(e => e.resourceData.id), ['A', 'B']);
    assert.strictEqual(events[0].receivedDateTime, '2026-10-01T09:00:00Z', 'the event keeps when the mail arrived');
    const next = h.updates[0].patch.lastCursor;
    assert.strictEqual(parseCursor(next)?.t, '2026-11-30T10:05:00Z');
    assert.deepStrictEqual(await h.poll({ ...sub, lastCursor: next }, {}), []);
});

test('a folder is found by name, at the top and then under the inbox, and read on lastModifiedDateTime', async () => {
    answer = (url) => {
        if (url.includes("/mailFolders?$filter=displayName eq 'Klantmail'")) return { status: 200, body: { value: [] } };
        if (url.includes("/mailFolders('inbox')/childFolders?$filter=displayName eq 'Klantmail'")) return { status: 200, body: { value: [{ id: 'F1' }] } };
        if (url.includes("/mailFolders('F1')/messages?$filter=lastModifiedDateTime ge")) return { status: 200, body: { value: [{ id: 'M1', lastModifiedDateTime: '2026-11-30T10:00:00Z' }] } };
        return { status: 404, body: {} };
    };
    const h = harness();
    const ref = cursorRef({ shared: false }, { kind: 'folder', name: 'Klantmail' });
    const events = await h.poll({ id: 's1', userId: 'u1', filter: { folder: 'Klantmail' }, lastCursor: JSON.stringify({ t: '2026-11-30T09:00:00Z', ids: [], m: ref }) }, {});
    assert.deepStrictEqual(events.map(e => e.resourceData.id), ['M1']);
});

test('a folder that is not there fails with words the owner can act on, without the name', async () => {
    const h = harness();
    const ref = cursorRef({ shared: false }, { kind: 'folder', name: 'Geheim dossier' });
    await assert.rejects(h.poll({ id: 's1', userId: 'u1', filter: { folder: 'Geheim dossier' }, lastCursor: JSON.stringify({ t: '2026-11-30T09:00:00Z', ids: [], m: ref }) }, {}),
        (/** @type {any} */ err) => err.message === FOLDER_MISSING_TEXT && !err.message.includes('Geheim'));
});

test('a cursor of another selection is not used: switching from a folder to a category starts over', async () => {
    const h = harness();
    const old = cursorRef({ shared: false }, { kind: 'folder', name: 'Bee' });
    const events = await h.poll({ id: 's1', userId: 'u1', filter: { category: 'Bee' }, lastCursor: JSON.stringify({ t: '2026-01-01T00:00:00Z', ids: [], m: old }) }, {});
    assert.deepStrictEqual(events, []);
    assert.strictEqual(parseCursor(h.updates[0].patch.lastCursor)?.m, cursorRef({ shared: false }, { kind: 'category', name: 'Bee' }));
});
