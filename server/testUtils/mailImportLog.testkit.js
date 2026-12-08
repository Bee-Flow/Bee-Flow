'use strict';

/**
 * The mailbox file import's log and row ledger in memory (appStudio/mailboxFileImportWrite.mts
 * ImportLogStore), for the tests of the write that do not look at attempts: every row the import
 * adds is kept by table, and removed when the import drops it.
 *
 *   const log = memoryLog();   // log.ledger: Map<rowId, tableId>
 */
function memoryLog() {
    const ledger = new Map();
    return {
        ledger,
        start: async () => 'entry-1',
        progress: async () => {},
        addRows: async (_a, _c, tableId, ids) => { for (const id of ids) ledger.set(id, tableId); },
        rowIds: async (_a, _c, tableId) => [...ledger].filter(([, t]) => t === tableId).map(([id]) => id),
        dropRows: async (_a, _c, ids) => { for (const id of ids) ledger.delete(id); },
        earlierAttemptRows: async () => [],
        settleAttempts: async () => {},
    };
}

module.exports = { memoryLog };
