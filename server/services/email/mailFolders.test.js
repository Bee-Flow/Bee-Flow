/**
 * A mail folder or label given by name, resolved to the id the provider wants.
 *
 * Run: cd server && node --test services/email/mailFolders.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { resolveOutlookFolder, resolveGmailLabel, outlookWellKnown, folderPath } = require('./mailFolders.mts');

const SHARED = '/users/support%40acme.nl';

/** A fake Graph: the folder tree of one mailbox, answering only paths under `base`. */
function graph(base, tree) {
    const paths = [];
    const get = async (path) => {
        paths.push(path);
        const [route] = path.split('?');
        if (!route.startsWith(`${base}/mailFolders`)) throw Object.assign(new Error('Graph API 404'), { status: 404 });
        const rest = route.slice(`${base}/mailFolders`.length);
        if (rest === '') return { value: tree.top };
        const m = rest.split('/');
        // '/<id>/childFolders'
        const id = decodeURIComponent(m[1]);
        return { value: tree.children[id] || [] };
    };
    return { get, paths };
}

const TREE = {
    top: [
        { id: 'AAinbox', displayName: 'Postvak IN' },
        { id: 'AAsent', displayName: 'Verzonden items' },
        { id: 'AAbee', displayName: 'Beeflow' },
        { id: 'AAarch', displayName: 'Archive' },
    ],
    children: {
        inbox: [{ id: 'AAorders', displayName: 'Orders' }],
        AAinbox: [{ id: 'AAorders', displayName: 'Orders' }],
        AAbee: [{ id: 'AAbee2025', displayName: '2025' }],
    },
};

test('a well-known name is used as it is, without a lookup (spaces and case ignored)', async () => {
    const { get, paths } = graph(SHARED, TREE);
    assert.strictEqual(await resolveOutlookFolder(get, SHARED, 'Inbox'), 'inbox');
    assert.strictEqual(await resolveOutlookFolder(get, SHARED, 'Sent Items'), 'sentitems');
    assert.strictEqual(await resolveOutlookFolder(get, SHARED, ''), 'inbox');
    assert.deepStrictEqual(paths, []);
});

test('a shared mailbox resolves a folder name to its id in THAT mailbox, case-insensitively', async () => {
    const { get, paths } = graph(SHARED, TREE);
    assert.strictEqual(await resolveOutlookFolder(get, SHARED, 'beeflow'), 'AAbee');
    assert.ok(paths.every((p) => p.startsWith(`${SHARED}/mailFolders`)), 'never the signed-in user\'s /me');
});

test('a personal mailbox looks in /me', async () => {
    const { get } = graph('/me', TREE);
    assert.strictEqual(await resolveOutlookFolder(get, '/me', 'Beeflow'), 'AAbee');
});

test('a localised inbox name is found by its display name', async () => {
    const { get } = graph(SHARED, TREE);
    assert.strictEqual(await resolveOutlookFolder(get, SHARED, 'postvak in'), 'AAinbox');
});

test('a single name not at the top level is looked for under the inbox', async () => {
    const { get } = graph(SHARED, TREE);
    assert.strictEqual(await resolveOutlookFolder(get, SHARED, 'orders'), 'AAorders');
});

test('a nested path walks one level at a time', async () => {
    const { get } = graph(SHARED, TREE);
    assert.strictEqual(await resolveOutlookFolder(get, SHARED, 'Inbox/Orders'), 'AAorders');
    assert.strictEqual(await resolveOutlookFolder(get, SHARED, 'Beeflow / 2025'), 'AAbee2025');
    assert.strictEqual(await resolveOutlookFolder(get, SHARED, 'Postvak IN/orders'), 'AAorders');
});

test('no such folder: a plain sentence naming it and a few folders that exist', async () => {
    const { get } = graph(SHARED, TREE);
    await assert.rejects(resolveOutlookFolder(get, SHARED, 'Facturen'), (err) => {
        assert.strictEqual(err.status, 404);
        assert.strictEqual(err.code, 'folder_not_found');
        assert.strictEqual(err.folder, 'Facturen');
        assert.ok(err.folders.includes('Beeflow'));
        assert.ok(err.folders.includes('Orders'));
        assert.match(err.message, /There is no folder called "Facturen"/);
        assert.ok(!err.message.includes('{'), 'no provider JSON in the sentence');
        return true;
    });
});

test('a next page of folders is followed', async () => {
    const pages = {
        first: { value: [{ id: 'A', displayName: 'One' }], '@odata.nextLink': 'https://graph/next' },
        next: { value: [{ id: 'B', displayName: 'Two' }] },
    };
    const get = async (path) => (path === 'https://graph/next' ? pages.next : pages.first);
    assert.strictEqual(await resolveOutlookFolder(get, '/me', 'two'), 'B');
});

test('helpers: well-known names and path segments', () => {
    assert.strictEqual(outlookWellKnown('Deleted Items'), 'deleteditems');
    assert.strictEqual(outlookWellKnown('Beeflow'), null);
    assert.deepStrictEqual(folderPath(' Inbox / Beeflow /'), ['Inbox', 'Beeflow']);
});

// ── Gmail ────────────────────────────────────────────────────────────────────

function gmail(labels) {
    let calls = 0;
    return {
        client: { users: { labels: { list: async () => { calls += 1; return { data: { labels } }; } } } },
        calls: () => calls,
    };
}

const LABELS = [
    { id: 'INBOX', name: 'INBOX', type: 'system' },
    { id: 'Label_7', name: 'Beeflow', type: 'user' },
    { id: 'Label_8', name: 'Clients/Open', type: 'user' },
];

test('gmail: a system label is its own id, without a lookup', async () => {
    const g = gmail(LABELS);
    assert.strictEqual(await resolveGmailLabel(g.client, 'inbox'), 'INBOX');
    assert.strictEqual(g.calls(), 0);
});

test('gmail: a label by name (any case), a nested label, and an id given as it is', async () => {
    const g = gmail(LABELS);
    assert.strictEqual(await resolveGmailLabel(g.client, 'beeflow'), 'Label_7');
    assert.strictEqual(await resolveGmailLabel(g.client, 'clients/open'), 'Label_8');
    assert.strictEqual(await resolveGmailLabel(g.client, 'Label_8'), 'Label_8');
});

test('gmail: no such label names the labels that exist', async () => {
    const g = gmail(LABELS);
    await assert.rejects(resolveGmailLabel(g.client, 'Facturen'), (err) => {
        assert.strictEqual(err.code, 'folder_not_found');
        assert.deepStrictEqual(err.folders, ['Inbox', 'Beeflow', 'Clients/Open']);
        return true;
    });
});
