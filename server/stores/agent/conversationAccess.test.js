const test = require('node:test');
const assert = require('node:assert/strict');

const PREFIX = 'abcdef12';
const SHARED = `${PREFIX}-0000-4000-8000-000000000001`;
const PRIVATE = `${PREFIX}-0000-4000-8000-000000000002`;
const rows = new Map([
    [SHARED, { id: SHARED, user_id: 'owner', project_id: 'project', shared_scope: 'project', agent_id: 'agent' }],
    [PRIVATE, { id: PRIVATE, user_id: 'owner', project_id: 'project', shared_scope: 'private', agent_id: 'agent' }],
]);

const { pg, close } = require('../../testUtils/pglitePool').usePglitePool();
const access = require('../../auth/projectAccess');
test.before(async () => {
    test.mock.method(access, 'getProjectRole', async (viewer, project) =>
        viewer === 'member' && project === 'project' ? 'viewer' : null);
    for (const table of ['agent_conversations', 'direct_conversations']) {
        await pg.exec(`CREATE TABLE ${table} (id TEXT PRIMARY KEY, user_id TEXT, project_id TEXT, shared_scope TEXT,
            agent_id TEXT, crypto_scope TEXT, title TEXT, updated_at TIMESTAMPTZ)`);
        for (const row of rows.values()) {
            await pg.query(`INSERT INTO ${table} (id, user_id, project_id, shared_scope, agent_id) VALUES ($1,$2,$3,$4,$5)`,
                [row.id, row.user_id, row.project_id, row.shared_scope, row.agent_id]);
        }
    }
});
test.after(close);

const { resolveConversationAccess, resolveConversationLink } = require('./conversationAccess');

for (const type of ['agent', 'direct']) {
    test(`${type} links expose exactly one readable match`, async () => {
        const agent = type === 'agent' ? 'agent' : undefined;
        assert.equal(await resolveConversationLink(PREFIX, 'member', type, agent), SHARED);
        assert.equal(await resolveConversationLink(PREFIX, 'outsider', type, agent), null);
        assert.equal(await resolveConversationLink(PREFIX, 'owner', type, agent), null);
        const fullId = await resolveConversationLink(SHARED, 'member', type, agent);
        assert.equal(fullId, SHARED);
        assert.ok(await resolveConversationAccess(fullId, 'member', type));
        assert.equal(await resolveConversationAccess(fullId, 'outsider', type), null);
        assert.ok(await resolveConversationAccess(PRIVATE, 'owner', type));
        assert.equal(await resolveConversationAccess(PRIVATE, 'member', type), null);
    });
}

test('an agent link cannot resolve a conversation belonging to a different agent', async () => {
    assert.equal(await resolveConversationLink(PREFIX, 'member', 'agent', 'other-agent'), null);
});

test('only eight lowercase hexadecimal characters trigger short link resolution', async () => {
    for (const id of ['abcdef1', 'abcdef123', 'ABCDEF12', 'abcdef1%', 'abcdef1_']) {
        assert.equal(await resolveConversationLink(id, 'member', 'direct'), id);
    }
});
