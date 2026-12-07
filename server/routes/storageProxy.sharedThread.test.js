// @typecheck strict
'use strict';

/**
 * GET /api/storage/file/{key}?conv=<id>&type=agent|direct: a project member sees the pictures and files of a chat
 * that was shared into their project (routes/storageProxy.js, core/conversation/sharedThreadFiles.mts).
 *
 * The web-search pictures of an answer are stored under the prefix of the person who asked, and the proxy served that
 * prefix to that person alone: every other member of a project-shared thread got a 403 and a broken image. The
 * request now names the thread, and the file is served when the caller may read the thread, the thread is shared into
 * a project, and a row its owner wrote names the key. Everything else is the 403 it was. The same holds for the files
 * of an editor's own turn in a colleague's thread: the rows that turn stores carry the editor as their author
 * (stores/agent/sharedThreadWrite.mts).
 *
 * Real routers, real stores on @electric-sql/pglite (testUtils/pglitePool.js), the real storage store on local disk
 * (testUtils/localStorage.js); only the session comes from outside.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/storageProxy.sharedThread.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'unit-test-session-secret-0123456789abcdef';
process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'thread-file-test-master-key-0123456789abcdef0123';

const { usePglitePool } = require('../testUtils/pglitePool');
const { close: closePg } = usePglitePool();
const { useLocalStorage } = require('../testUtils/localStorage');
const storage = useLocalStorage();
const h = require('../testUtils/routeHarness');

const ORG_A = 'org-thread-a';
const ORG_B = 'org-thread-b';
/** @param {string} id @param {string} org */
const person = (id, org) => ({ id, username: id, email: `${id}@thread.test`, organizationId: org, role: 'user', orgRole: 'member', groups: [] });
const ALICE = person('u-alice', ORG_A); // owns the threads and the project
const BOB = person('u-bob', ORG_A); // viewer on the project
const CAROL = person('u-carol', ORG_A); // same organisation, not on the project
const DAVE = person('u-dave', ORG_B); // another organisation
const ERIN = person('u-erin', ORG_A); // editor on the project: asks the AI in Alice's shared threads

const PICTURE = 'users/u-alice/images/web-0123abcd.jpg';
const AGENT_PICTURE = 'users/u-alice/images/web-4567cdef.png';
const PRIVATE_PICTURE = 'users/u-alice/images/web-89ab0123.jpg';
const NOT_IN_THREAD = 'users/u-alice/uploads/salary.pdf';
const TYPED_BY_BOB = 'users/u-alice/uploads/typed-by-bob.pdf';
// Stored by Erin's own turns, under her prefix.
const ERIN_PICTURE = 'users/u-erin/images/web-e0e0e0e0.jpg';
const ERIN_UPLOAD = 'users/u-erin/uploads/erin-notes.pdf';
const ERIN_AGENT_IMAGE = 'users/u-erin/images/gen-e1e1e1e1.png';
const ERIN_UNNAMED = 'users/u-erin/uploads/erin-own.pdf';
const ERIN_IN_ALICES_ROW = 'users/u-erin/images/web-e2e2e2e2.jpg';
const TYPED_BY_ERIN = 'users/u-alice/uploads/typed-by-erin.pdf';
const KEYS = [PICTURE, AGENT_PICTURE, PRIVATE_PICTURE, NOT_IN_THREAD, TYPED_BY_BOB,
    ERIN_PICTURE, ERIN_UPLOAD, ERIN_AGENT_IMAGE, ERIN_UNNAMED, ERIN_IN_ALICES_ROW, TYPED_BY_ERIN];

/** storageStore.buildProxyUrl, as written there. */
const proxyUrl = (/** @type {string} */ key) => `/api/storage/file/${key.split('/').map(encodeURIComponent).join('/')}`;

/** @type {ReturnType<typeof h.serve>} */
let api;
const ids = { direct: '', agent: '', private: '' };

/**
 * One finished direct-chat turn of `user` in the shared direct thread, saved the way
 * routes/ai/directChat/finalizeTurn.js persistTurn saves it: a shared thread has no anchor, so the turn's rows go
 * after what the asker read and the whole array goes to updateDirectConversation, which appends the new rows.
 * @param {{ id: string }} user @param {Record<string, unknown>[]} rows
 */
async function directTurn(user, rows) {
    const agentStore = require('../stores/agentStore');
    const { placeTurnRows } = require('../core/conversation/historyMerge');
    const conv = await agentStore.getDirectConversation(ids.direct, user.id, { encryptionKey: null });
    assert.ok(conv, `${user.id} reads the thread`);
    await agentStore.updateDirectConversation(ids.direct, placeTurnRows(conv.messages || [], rows, null), user.id, null, { encryptionKey: null });
}

/**
 * One finished agent-chat turn of `user` in the shared agent thread, saved the way
 * core/agentRuntime/chatStream/turnHistory.js persistDurable saves it (turnSaver, then saveConversationTurn).
 * @param {{ id: string }} user @param {Record<string, unknown>[]} rows
 */
async function agentTurn(user, rows) {
    const agentStore = require('../stores/agentStore');
    const { turnSaver } = require('../core/conversation/historyMerge');
    const stored = (await agentStore.getConversationById(ids.agent, null, { restore: false }))?.messages || [];
    const save = turnSaver([...stored, ...rows], stored);
    assert.ok(save);
    await save((turn) => agentStore.saveConversationTurn(ids.agent, turn, null, user.id));
}

before(async () => {
    await storage.ready();
    for (const key of KEYS) await storage.put(key, `bytes of ${key}`, key.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

    const userStore = require('../stores/userStore');
    await userStore.initDB();
    // The organisations as rows with the encryption tier a new one gets (stores/initialTier.js), so the threads below
    // are sealed. Not createOrganization: it also starts background work (a signing key) that would still be running
    // when the pool goes back to the real one.
    const db = require('../db');
    const { applyDefaultEncryptionTier } = require('../stores/initialTier');
    for (const [id, name] of [[ORG_A, 'Org A'], [ORG_B, 'Org B']]) {
        await db.run('INSERT INTO organizations (id, name) VALUES ($1, $2)', [id, name]);
        await applyDefaultEncryptionTier(id, { userStore });
    }
    for (const u of [ALICE, BOB, CAROL, DAVE, ERIN]) await userStore.createUser({ ...u, passwordHash: 'x' });
    const agentStore = require('../stores/agentStore');
    await agentStore.initDB();

    const projectStore = require('../stores/projectStore');
    const project = await projectStore.createProject({
        name: 'Venue', description: '', customInstructions: '', color: '', icon: '',
        ownerId: ALICE.id, organizationId: ORG_A, knowledgeBaseIds: [], extractMemories: false,
    });
    await projectStore.shareProject(project.id, 'user', BOB.id, 'viewer');
    await projectStore.shareProject(project.id, 'user', ERIN.id, 'editor');

    const { shareConversationToProject } = require('../stores/agent/sharedConversations');

    // A direct chat of Alice's with the pictures a web search kept, shared into the project.
    const direct = await agentStore.createDirectConversation(ALICE.id, 'fast');
    ids.direct = direct.id;
    await agentStore.updateDirectConversation(direct.id, [
        { role: 'user', content: 'Find pictures of the venue' },
        // A row with another author (author_user_id) that names Alice's file: it opens nothing of hers.
        { role: 'user', content: `Show ${proxyUrl(TYPED_BY_BOB)}`, authorUserId: BOB.id },
        { role: 'assistant', content: `Here it is:\n\n![The venue](${proxyUrl(PICTURE)})` },
    ], ALICE.id);
    await shareConversationToProject({ conversationId: direct.id, type: 'direct', projectId: project.id, ownerId: ALICE.id, orgId: ORG_A, encryptionKey: null });

    // An agent chat of hers, shared too, with the picture in an A2UI Image.
    const agent = await agentStore.createAgent('Venue scout', 'thread file test', 'You are a test.', ALICE.id);
    const agentConv = await agentStore.createConversation(agent.id, ALICE.id, 'Venue');
    ids.agent = agentConv.id;
    await agentStore.updateConversation(agentConv.id, [
        { role: 'user', content: 'And a floor plan' },
        { role: 'assistant', content: 'Shown below.', a2ui: [{ updateComponents: { surfaceId: 's1', components: [{ id: 'img', component: 'Image', url: proxyUrl(AGENT_PICTURE) }] } }] },
    ], null, ALICE.id);
    await shareConversationToProject({ conversationId: agentConv.id, type: 'agent', projectId: project.id, ownerId: ALICE.id, orgId: ORG_A, encryptionKey: null });

    // A chat she kept to herself, filed in the same project.
    const own = await agentStore.createDirectConversation(ALICE.id, 'fast');
    ids.private = own.id;
    await agentStore.updateDirectConversation(own.id, [
        { role: 'assistant', content: `![Mine](${proxyUrl(PRIVATE_PICTURE)})` },
    ], ALICE.id);
    assert.ok(await projectStore.assignConversation(own.id, project.id, ALICE.id), 'filed in the project');

    // Turns in the shared threads, stored the way the turn engines store them.
    await directTurn(ALICE, [
        { role: 'user', content: 'Is this the right venue?' },
        { role: 'assistant', content: `Erin's picture: ![Hall](${proxyUrl(ERIN_IN_ALICES_ROW)})` },
    ]);
    await directTurn(ERIN, [
        // An author in the turn's own copy of a row is not taken: the row is Erin's, so Alice's file stays closed.
        { role: 'user', content: `Compare with ${proxyUrl(TYPED_BY_ERIN)}`, authorUserId: ALICE.id,
            attachments: [{ name: 'erin-notes.pdf', type: 'application/pdf', storageKey: ERIN_UPLOAD }] },
        { role: 'assistant', content: `The hall:\n\n![Hall](${proxyUrl(ERIN_PICTURE)})` },
    ]);
    await agentTurn(ERIN, [
        { role: 'user', content: 'Draw the stage' },
        { role: 'assistant', content: 'Here it is.', images: [{ url: proxyUrl(ERIN_AGENT_IMAGE), mimeType: 'image/png', storageKey: ERIN_AGENT_IMAGE }] },
    ]);

    api = h.serve('/api/storage', require('./storageProxy'), { user: BOB });
}, { timeout: 120_000 });

after(async () => {
    await api?.close();
    storage.close();
    await closePg();
});

/** @param {string} key @param {Record<string, string>} query @param {Record<string, unknown>} user */
async function get(key, query, user) {
    const qs = new URLSearchParams(query).toString();
    return api.call('GET', `${proxyUrl(key)}${qs ? `?${qs}` : ''}`, { user });
}

test('a project member sees the picture in a colleague\'s shared direct chat', async () => {
    const res = await get(PICTURE, { conv: ids.direct, type: 'direct' }, BOB);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.text, `bytes of ${PICTURE}`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('a project member sees the picture an A2UI surface shows in a shared agent chat', async () => {
    const res = await get(AGENT_PICTURE, { conv: ids.agent, type: 'agent' }, BOB);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.text, `bytes of ${AGENT_PICTURE}`);
});

test('the owner still reads her own file, with or without the thread named', async () => {
    assert.equal((await get(PICTURE, {}, ALICE)).status, 200);
    assert.equal((await get(PICTURE, { conv: ids.direct, type: 'direct' }, ALICE)).status, 200);
});

test('without the thread named, a colleague\'s file is still refused', async () => {
    const res = await get(PICTURE, {}, BOB);
    assert.equal(res.status, 403);
    assert.ok(!res.text.includes('bytes of'), 'no bytes came back');
});

test('someone of the same organisation who is not on the project is refused', async () => {
    const res = await get(PICTURE, { conv: ids.direct, type: 'direct' }, CAROL);
    assert.equal(res.status, 403);
    assert.ok(!res.text.includes('bytes of'));
});

test('someone of another organisation is refused', async () => {
    const res = await get(PICTURE, { conv: ids.direct, type: 'direct' }, DAVE);
    assert.equal(res.status, 403);
    assert.ok(!res.text.includes('bytes of'));
});

test('a file of the owner that the thread does not name is refused', async () => {
    const res = await get(NOT_IN_THREAD, { conv: ids.direct, type: 'direct' }, BOB);
    assert.equal(res.status, 403);
    assert.ok(!res.text.includes('bytes of'));
});

test('a file of the owner named only in a row somebody else wrote is refused', async () => {
    const res = await get(TYPED_BY_BOB, { conv: ids.direct, type: 'direct' }, BOB);
    assert.equal(res.status, 403);
    assert.ok(!res.text.includes('bytes of'));
});

test('a picture in a private chat is refused, even to a member of the project it is filed in', async () => {
    const res = await get(PRIVATE_PICTURE, { conv: ids.private, type: 'direct' }, BOB);
    assert.equal(res.status, 403);
    assert.ok(!res.text.includes('bytes of'));
});

test('a picture of one thread is refused through another thread that does not name it', async () => {
    const res = await get(PICTURE, { conv: ids.agent, type: 'agent' }, BOB);
    assert.equal(res.status, 403);
});

test('the threads above are sealed under the project key: the check opens them the way a member\'s read does', async () => {
    const db = require('../db');
    for (const [table, id] of [['direct_conversations', ids.direct], ['agent_conversations', ids.agent]]) {
        const row = await db.getOne(`SELECT shared_scope, crypto_scope FROM ${table} WHERE id = $1`, [id]);
        assert.deepEqual({ ...row }, { shared_scope: 'project', crypto_scope: 'project' }, table);
    }
    const rows = await db.getAll('SELECT content FROM conversation_messages WHERE conversation_id = ANY($1::text[])', [[ids.direct, ids.agent]]);
    assert.ok(rows.length > 0 && rows.every((r) => String(r.content).startsWith('{"_bfenc"')), 'every stored message is an envelope');
});

test('the thread named with the wrong kind, no kind, or twice is refused', async () => {
    assert.equal((await get(PICTURE, { conv: ids.direct, type: 'agent' }, BOB)).status, 403);
    assert.equal((await get(PICTURE, { conv: ids.direct }, BOB)).status, 403);
    const twice = await api.call('GET', `${proxyUrl(PICTURE)}?conv=${ids.direct}&conv=${ids.direct}&type=direct`, { user: BOB });
    assert.equal(twice.status, 403);
});

// ── A member's own turn: the rows it stores carry its author, so the files under their prefix show to the others ──

/** @param {string} conversationId */
async function authorsOf(conversationId) {
    const db = require('../db');
    const rows = await db.getAll('SELECT role, author_user_id FROM conversation_messages WHERE conversation_id = $1 ORDER BY seq', [conversationId]);
    return rows.map((r) => [r.role, r.author_user_id ?? null]);
}

test('the rows of an editor\'s turn carry her as their author; the owner\'s turns carry none', async () => {
    assert.deepEqual(await authorsOf(ids.direct), [
        ['user', null], ['user', BOB.id], ['assistant', null], // written before the thread was shared
        ['user', null], ['assistant', null], // Alice's turn
        ['user', ERIN.id], ['assistant', ERIN.id], // Erin's turn
    ]);
    assert.deepEqual(await authorsOf(ids.agent), [['user', null], ['assistant', null], ['user', ERIN.id], ['assistant', ERIN.id]]);
});

test('a member and the owner see the picture and the attachment of an editor\'s turn in a shared direct chat', async () => {
    for (const user of [BOB, ALICE]) {
        for (const key of [ERIN_PICTURE, ERIN_UPLOAD]) {
            const res = await get(key, { conv: ids.direct, type: 'direct' }, user);
            assert.equal(res.status, 200, `${user.id} ${key}: ${res.text}`);
            assert.equal(res.text, `bytes of ${key}`);
        }
    }
});

test('a member and the owner see the image an editor\'s agent turn made', async () => {
    for (const user of [BOB, ALICE]) {
        const res = await get(ERIN_AGENT_IMAGE, { conv: ids.agent, type: 'agent' }, user);
        assert.equal(res.status, 200, `${user.id}: ${res.text}`);
    }
});

test('the editor\'s picture is refused to a non-member, another organisation, and through a thread that does not name it', async () => {
    /** @type {Array<[Record<string, unknown>, Record<string, string>]>} */
    const refused = [
        [CAROL, { conv: ids.direct, type: 'direct' }],
        [DAVE, { conv: ids.direct, type: 'direct' }],
        [BOB, { conv: ids.private, type: 'direct' }],
        [BOB, { conv: ids.agent, type: 'agent' }],
        [BOB, {}],
    ];
    for (const [user, query] of refused) {
        const res = await get(ERIN_PICTURE, query, user);
        assert.equal(res.status, 403, `${user.id} ${JSON.stringify(query)}`);
        assert.ok(!res.text.includes('bytes of'));
    }
});

test('a file of the editor that no row of hers names is refused, even when a row of the owner names it', async () => {
    for (const key of [ERIN_UNNAMED, ERIN_IN_ALICES_ROW]) {
        const res = await get(key, { conv: ids.direct, type: 'direct' }, BOB);
        assert.equal(res.status, 403, key);
    }
});

test('an author a turn\'s own row claims is not taken: the owner\'s file it names stays closed', async () => {
    const res = await get(TYPED_BY_ERIN, { conv: ids.direct, type: 'direct' }, BOB);
    assert.equal(res.status, 403);
    assert.ok(!res.text.includes('bytes of'));
});
