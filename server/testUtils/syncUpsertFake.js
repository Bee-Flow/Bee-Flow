// @typecheck strict
/**
 * A stand-in for upsertRowsByKey (appStudio/actionExecutor/upsertByKey.mts) in the connector sync
 * tests, built on the harness's own fakes: the keys are looked up through its `compileKeyIndex` and
 * `query` (connectorSyncKeys.existingKeyMap), a stored key is updated through its `writeRecord`, a
 * new one inserted through its `writeRecordBatch`. So a harness that models the table as a map
 * keeps observing the same writes, and the sync gets the result shape it reads (`keyIds`).
 *
 * Install it with `deps.upsertRows = upsertThroughDeps(deps)` (the deps object the sync is given).
 */

const { existingKeyMap } = require('../appStudio/connectorSyncKeys');
const { keyText } = require('../appStudio/actionExecutor/upsertByKey.mts');

/**
 * @typedef {{ id: string, userId: string }} FakeApp
 * @typedef {Record<string, unknown>} FakeRow
 * @typedef {{
 *   compileKeyIndex: (table: unknown, keyColumn: string, keys: string[], filter: unknown) => { sql: string, params: unknown[] },
 *   query: (userId: string, appId: string, sql: string, params: unknown[]) => Promise<{ rows: FakeRow[] }>,
 *   writeRecord: (app: FakeApp, model: unknown, table: unknown, row: FakeRow, opts: { viewer: unknown, recordId: unknown }) => Promise<{ changes?: number } | null | undefined>,
 *   writeRecordBatch: (app: FakeApp, model: unknown, table: unknown, rows: FakeRow[], opts: { viewer: unknown }) => Promise<string[]>,
 *   upsertRows?: ReturnType<typeof upsertThroughDeps>,
 *   ownerRefusal?: () => Promise<unknown>,
 *   flushRetention?: () => Promise<void>,
 *   stageRetentionAttachments?: () => Promise<void>,
 *   listRetentionBlobShas?: () => Promise<unknown[]>,
 *   finalizeRetentionBlob?: () => Promise<void>,
 * }} SyncFakeDeps
 */

/**
 * @param {SyncFakeDeps} deps
 */
function upsertThroughDeps(deps) {
    /**
     * @param {FakeApp} app @param {unknown} model @param {unknown} table @param {FakeRow[]} rows
     * @param {{ keyFields: string[], viewer: unknown }} opts
     */
    return async (app, model, table, rows, { keyFields, viewer }) => {
        const [column] = keyFields;
        const keyOf = (/** @type {FakeRow} */ r) => keyText(r[column]);
        const lookup = /** @type {Parameters<typeof existingKeyMap>[4]} */ (/** @type {unknown} */ (deps));
        const existing = await existingKeyMap(app, table, column, rows.map(keyOf), lookup);
        /** @type {Map<string, string>} */
        const keyIds = new Map();
        let updated = 0;
        for (const row of rows) {
            const id = existing.get(keyOf(row));
            if (!id) continue;
            const res = await deps.writeRecord(app, model, table, row, { viewer, recordId: id });
            if (res?.changes) updated += 1;
            keyIds.set(keyOf(row), String(id));
        }
        const news = rows.filter((r) => !existing.has(keyOf(r)));
        /** @type {string[]} */
        const inserted = news.length ? await deps.writeRecordBatch(app, model, table, news, { viewer }) : [];
        news.forEach((r, i) => { if (inserted[i]) keyIds.set(keyOf(r), inserted[i]); });
        return { inserted, updated, unchanged: 0, matchedIds: [...keyIds.values()], emptyKeys: 0, folded: 0, wouldInsert: news.length, keyIds };
    };
}

/**
 * The deps every sync harness adds: the upsert above and an owner who may sync.
 * @template {Record<string, unknown>} T
 * @param {T} deps  the harness's deps, holding at least what SyncFakeDeps names
 * @returns {T}
 */
function withSyncFakes(deps) {
    const d = /** @type {SyncFakeDeps} */ (/** @type {unknown} */ (deps));
    d.upsertRows = upsertThroughDeps(d);
    if (!d.ownerRefusal) d.ownerRefusal = async () => null;
    d.flushRetention ??= async () => {};
    d.stageRetentionAttachments ??= async () => {};
    d.listRetentionBlobShas ??= async () => [];
    d.finalizeRetentionBlob ??= async () => {};
    return deps;
}

module.exports = { upsertThroughDeps, withSyncFakes };
