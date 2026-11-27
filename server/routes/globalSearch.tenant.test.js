'use strict';

/**
 * GET /api/search across organisations, end to end on the real stores
 * (PGlite): what a member of org B owns (a chat, a document, a project, an
 * agent draft) is found by its owner and by nobody in org A, under the same
 * search word. The route is the real router with its real kinds and gates;
 * only the session comes from outside, as in tenantIsolation.matrix.test.js.
 *
 * Run: cd server && node --test routes/globalSearch.tenant.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'search-test-session-secret-0123456789abcdef';
process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'search-test-master-key-0123456789abcdef0123456789';

const { usePglitePool } = require('../testUtils/pglitePool');
const { ladderPglite } = require('../testUtils/pgliteTemplate');
// The schema the boot ladder leaves behind: every kind's table exists.
const { close: closePg } = usePglitePool(ladderPglite());
const h = require('../testUtils/routeHarness');

const ORG_A = 'org-search-a';
const ORG_B = 'org-search-b';
const USER_A = { id: 'u-search-a', username: 'search-a', email: 'a@search.test', organizationId: ORG_A, role: 'user', orgRole: 'member', groups: [] };
const USER_B = { id: 'u-search-b', username: 'search-b', email: 'b@search.test', organizationId: ORG_B, role: 'user', orgRole: 'member', groups: [] };
const WORD = 'okapi';

/** @type {ReturnType<typeof h.serve>} */
let api;

before(async () => {
    const userStore = require('../stores/userStore');
    await userStore.initDB();
    const plan = await userStore.createPlan({ name: 'Search plan', tier: 'pro', allowed_features: ['agents', 'notebooks', 'knowledge'] });
    for (const [id, name] of [[ORG_A, 'Org A'], [ORG_B, 'Org B']]) {
        await userStore.createOrganization({ id, name }, { autoGrantTrial: false });
        await userStore.setOrgSubscription(id, { plan_id: plan.id, status: 'active' });
    }
    for (const u of [USER_A, USER_B]) await userStore.createUser({ ...u, passwordHash: 'x' });
    // PGlite is one session: every store runs its own init here, one at a time, before the kinds run side by side.
    for (const store of ['agentStore', 'documentStore', 'projectStore', 'coworkStore', 'transcriptionStore', 'knowledgeBases', 'automationStore',
        'datatableStore', 'studioAppStore', 'webpageStore', 'skillStore', 'notebookStore', 'projectChatStore', 'projectTaskStore', 'configStore']) {
        const s = require(`../stores/${store}`);
        if (typeof s.initDB === 'function') await s.initDB();
    }
    const agentStore = require('../stores/agentStore');
    const orgB = /** @type {null} */ (/** @type {unknown} */ (ORG_B));
    await agentStore.createAgent(`Okapi helper of B`, 'tenant fixture', 'You are a test.', USER_B.id, null, [], true, true, false, {}, orgB);
    const chat = await agentStore.createDirectConversation(USER_B.id, 'fast');
    await agentStore.updateDirectConversation(chat.id, [{ role: 'user', content: 'What does the okapi cost?' }], USER_B.id);
    await agentStore.updateDirectConversationTitle(chat.id, 'Budget of B', USER_B.id);
    await require('../stores/documentStore').createDocument({ userId: USER_B.id, organizationId: ORG_B, name: 'Okapi contract of B', docType: 'letter' });
    // The word only in the text of a document, and only in what was said in a meeting.
    await require('../stores/documentStore').createDocument({ userId: USER_B.id, organizationId: ORG_B, name: 'Lease of B', docType: 'letter', bodyHtml: '<p>The <b>okapi</b> stays in the east wing.</p>' });
    await require('../stores/transcriptionStore').createTranscription({ userId: USER_B.id, organizationId: ORG_B, title: 'Weekly of B', fileName: 'w.m4a', fullText: 'Then we spoke about the okapi pen for a while.', transcript: '-' });
    await require('../stores/projectStore').createProject({
        name: 'Okapi project of B', description: 'tenant fixture', customInstructions: '', color: '', icon: '',
        ownerId: USER_B.id, organizationId: ORG_B, knowledgeBaseIds: [], extractMemories: false,
    });
    api = h.serve('/api/search', require('./globalSearch.mts').makeGlobalSearchRouter(), { user: USER_A });
}, { timeout: 120_000 });

after(async () => {
    await api?.close();
    await closePg();
});

/** @param {any} body */
const hitIds = (body) => Object.values(body.results || {}).flat().map((/** @type {any} */ r) => r.id);

test('the owner in org B finds their own chat, document, project and agent', async () => {
    const res = await api.call('GET', `/api/search?q=${WORD}`, { user: USER_B });
    assert.equal(res.status, 200, res.text.slice(0, 300));
    const { results } = res.body;
    assert.equal(results.chats?.length, 1, `chats: ${JSON.stringify(res.body)}`);
    assert.equal(results.chats[0].snippet, 'What does the okapi cost?', 'found by a word in a message, with that message as the excerpt');
    assert.equal(results.documents?.length, 2, `documents: ${JSON.stringify(results.documents)}`);
    assert.equal(results.documents[1].snippet, 'The okapi stays in the east wing.', 'found by a word in the body, with that sentence as the excerpt');
    assert.equal(results.meetingNotes?.length, 1, `meetings: ${JSON.stringify(results.meetingNotes)} searched ${res.body.searched}`);
    assert.equal(results.meetingNotes[0].snippet, 'Then we spoke about the okapi pen for a while.', 'found by a word in the transcript');
    assert.equal(res.body.scopes.meetings, 1);
    assert.equal(results.agents?.length, 1, `agents: ${JSON.stringify(results.agents)}`);
    assert.equal(results.projects?.length, 1, `projects: ${JSON.stringify(results.projects)}`);
    assert.deepEqual(res.body.errors, []);
});

test('a member of org A finds nothing of org B under the same word', async () => {
    const res = await api.call('GET', `/api/search?q=${WORD}`, { user: USER_A });
    assert.equal(res.status, 200, res.text.slice(0, 300));
    assert.deepEqual(hitIds(res.body), [], `org A saw: ${JSON.stringify(res.body.results)}`);
});
