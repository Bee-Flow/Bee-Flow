// @typecheck
/**
 * The boot migration that removes the legacy messages_json copy of conversations: it runs the store's cleanup
 * (stores/agent/legacyBlobCleanup.mts, whose cases are in its own .pg.test.js), logs counts and no message text, and a
 * second run changes nothing. On the boot ladder's schema (PGlite).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test migrations/conversation-legacy-copy-cleanup-2026-12.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../testUtils/pglitePool');
const { ladderPglite } = require('../testUtils/pgliteTemplate');

const { pg, close } = usePglitePool(ladderPglite());
const { up } = require('./conversation-legacy-copy-cleanup-2026-12');
test.after(close);

const MESSAGES = [{ role: 'user', content: 'Quarterly figures?' }, { role: 'assistant', content: 'Up four percent.' }];

/** Run up() and keep what it logged. */
async function upLogged() {
    /** @type {string[]} */
    const lines = [];
    const original = console.log;
    console.log = (/** @type {unknown[]} */ ...args) => { lines.push(args.map(String).join(' ')); };
    try {
        return { out: await up(), logged: lines.join('\n') };
    } finally {
        console.log = original;
    }
}

test('a conversation whose rows mirror its copy is switched once; the log holds counts and no message text', async () => {
    const directConversations = require('../stores/agent/directConversations');
    const conv = await directConversations.createDirectConversation('u1', 'fast');
    await directConversations.updateDirectConversation(conv.id, MESSAGES, 'u1');
    await pg.query('UPDATE direct_conversations SET messages_migrated = FALSE, messages_json = $1 WHERE id = $2', [JSON.stringify(MESSAGES), conv.id]);

    const first = await upLogged();
    assert.equal(first.out.switched, 1);
    assert.match(first.logged, /1 conversation\(s\) switched to their rows/);
    assert.ok(!first.logged.includes('Quarterly') && !first.logged.includes('percent'), 'no message text in the log');
    const { rows } = await pg.query('SELECT messages_migrated, messages_json FROM direct_conversations WHERE id = $1', [conv.id]);
    assert.deepEqual(rows[0], { messages_migrated: true, messages_json: '[]' });

    const second = await upLogged();
    assert.deepEqual(second.out, { switched: 0, notMirrored: 0, unreadable: 0, blanked: { agent: 0, direct: 0 } });
});
