// @typecheck strict
'use strict';

/**
 * GET /api/storage/file/{key}?conv=<id>&type=agent|direct: a project member sees the pictures and files of a chat
 * that was shared into their project (routes/storageProxy.js, core/conversation/sharedThreadFiles.mts).
 *
 * The web-search pictures of an answer are stored under the prefix of the person who asked, and the proxy served that
 * prefix to that person alone: every other member of a project-shared thread got a 403 and a broken image. The
 * request now names the thread, and the file is served when the caller may read the thread, the thread is shared into
 * a project, and a row its owner wrote names the key. Everything else is the 403 it was.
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

const PICTURE = 'users/u-alice/images/web-0123abcd.jpg';
const AGENT_PICTURE = 'users/u-alice/images/web-4567cdef.png';
const PRIVATE_PICTURE = 'users/u-alice/images/web-89ab0123.jpg';
const NOT_IN_THREAD = 'users/u-alice/uploads/salary.pdf';
const TYPED_BY_BOB = 'users/u-alice/uploads/typed-by-bob.pdf';
const KEYS = [PICTURE, AGENT_PICTURE, PRIVATE_PICTURE, NOT_IN_THREAD, TYPED_BY_BOB];

/** storageStore.buildProxyUrl, as written there. */
const proxyUrl = (/** @type {string} */ key) => `/api/storage/file/${key.split('/').map(encodeURIComponent).join('/')}`;

/** @type {ReturnType<typeof h.serve>} */
let api;
const ids = { direct: '', agent: '', private: '' };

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
    for (const u of [ALICE, BOB, CAROL, DAVE]) await userStore.createUser({ ...u, passwordHash: 'x' });
    const agentStore = require('../stores/agentStore');
    await agentStore.initDB();

    const projectStore = require('../stores/projectStore');
    const project = await projectStore.createProject({
        name: 'Venue', description: '', customInstructions: '', color: '', icon: '',
        ownerId: ALICE.id, organizationId: ORG_A, knowledgeBaseIds: [], extractMemories: false,
    });
    await projectStore.shareProject(project.id, 'user', BOB.id, 'viewer');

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
