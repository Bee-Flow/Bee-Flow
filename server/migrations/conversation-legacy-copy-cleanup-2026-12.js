// @typecheck strict
/**
 * Migration: remove the legacy messages_json copy of agent and direct conversations (2026-12).
 *
 * A full write of a conversation used to store its messages twice: as rows in conversation_messages, encrypted per
 * the organisation's policy, and as an unencrypted JSON copy in messages_json. Writes no longer keep that copy, and a
 * conversation that is opened again drops it; this does the same once for every conversation nobody opens again
 * (stores/agent/legacyBlobCleanup.mts): a conversation whose rows mirror its copy is switched to its rows, and the
 * copy of one that already reads from its rows is emptied. One without rows is left to the background migration, one
 * whose rows do not mirror its copy or that cannot be read here stays as it is; all are counted.
 *
 * Idempotent: a second run finds only what the first one left. Logs counts only.
 */

async function up() {
    const { cleanUpLegacyBlobs } = require('../stores/agent/legacyBlobCleanup.mts');
    const out = await cleanUpLegacyBlobs();
    console.log(
        `[Migration] conversation-legacy-copy-cleanup-2026-12: ${out.switched} conversation(s) switched to their rows, `
        + `${out.blanked.agent + out.blanked.direct} copy(ies) of migrated conversations emptied, `
        + `${out.notMirrored} left to the background migration, ${out.unreadable} not readable here`,
    );
    return out;
}

module.exports = { up };

if (require.main === module) {
    up().then(() => process.exit(0)).catch(err => {
        console.error(err);
        process.exit(1);
    });
}
