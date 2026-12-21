// @typecheck
/**
 * stores/studioApp/writers.js — the guarded writers bound to one database
 * (makeStudioAppWriters), the app's own set over db.js, and the wrappers that
 * keep the automation-usage index in step with every definition write.
 */

const { dep } = require('./deps');
const { initDB } = require('./schema');
const { guardOf } = require('./shared');
const { createStudioApp, updateStudioApp, saveDefinition, rewriteDefinitionWith } = require('./apps');
const { setStudioAppPublished, setStudioAppAudience, publishDefinitionWith } = require('./publish');
const { deleteStudioApp } = require('./deleteApp');
const { restoreVersion } = require('./versions');
const { republishVersion } = require('./republish.mts');
const { setBuilderSession } = require('./builderSession');
const { bestEffort } = require('../../utils/bestEffort');

const { run, getOne, getAll, getClient, withTransaction } = dep('db');

// ── The guarded writers, over one database ─────────────────────────
//
// Every writer the managed-write lock covers takes an `io` context as its first
// argument: the database, its schema init and the guard. Those functions are
// module-private under their exported names; the app binds them to db.js below;
// a pglite test builds its own set with makeStudioAppWriters, so the lock is
// proven against a real Postgres without replacing a module.

/**
 * @param {{ run: Function, getOne: Function, getAll: Function, getClient: () => Promise<any>, withTransaction: (fn: (client: any) => Promise<any>) => Promise<any> }} db
 * @param {{ ready?: () => Promise<unknown>, managedParts?: { assertManagedWrite: Function }|null }} [opts]
 */
function makeStudioAppWriters(db, { ready = async () => {}, managedParts = null } = {}) {
    const io = { db, ready, managedParts };
    return {
        updateStudioApp: (id, updates, ownerId, opts) => updateStudioApp(io, id, updates, ownerId, opts),
        saveDefinition: (id, ownerId, definition, opts) => saveDefinition(io, id, ownerId, definition, opts),
        setStudioAppPublished: (id, isPublished, ownerId, sharedGroups, organizationId, publishedDefinition, publishedVersion, guard) =>
            setStudioAppPublished(io, id, isPublished, ownerId, sharedGroups, organizationId, publishedDefinition, publishedVersion, guard),
        setStudioAppAudience: (id, ownerId, audience) => setStudioAppAudience(io, id, ownerId, audience),
        publishDefinitionWith: (client, id, definition, version, opts) => publishDefinitionWith(io, client, id, definition, version, opts),
        deleteStudioApp: (id, ownerId, opts) => deleteStudioApp(io, id, ownerId, opts),
        restoreVersion: (appId, versionId, ownerId, opts) => restoreVersion(io, appId, versionId, ownerId, opts),
        republishVersion: (appId, versionId, ownerId, opts) => republishVersion(io, appId, versionId, ownerId, opts),
        setBuilderSession: (appId, userId, snapshot, opts) => setBuilderSession(io, appId, userId, snapshot, opts),
        /** null | {solutionId, stage, stageProjectId}: the stage an app belongs to (cached lookup). */
        managedInfoOfApp: (app) => guardOf(io).managedInfo(app && app.projectId ? app.projectId : null),
    };
}

// The app's set: db.js behind the store's schema init. Wrapped, not bound, so
// a test that replaces '../db' before requiring this store is still honoured.
const writers = makeStudioAppWriters({
    run: (sql, params) => run(sql, params),
    getOne: (sql, params) => getOne(sql, params),
    getAll: (sql, params) => getAll(sql, params),
    getClient: () => getClient(),
    withTransaction: (fn) => withTransaction(fn),
}, { ready: initDB });

// ── THE AUTOMATION INDEX HANGS ON THE WRITER, NOT ON THE ROUTE ─────
//
// `automation_usage` answers "which button runs this automation", and the
// automation editor shows that as the capsule "Used by 1 button". It is the
// only screen on which someone about to delete or deactivate an automation
// sees that an app button depends on it.
//
// `reconcileAutomationUsage` is delete-then-insert on (consumer_kind,
// consumer_id), so a writer that skips the reconcile leaves the rows of the
// PREVIOUS definition in place: an action that loses its automation keeps the
// capsule alive, and one that gains one never gets in.
//
// That is why it sits here, around the THREE functions that really change
// `studio_apps.definition` — createStudioApp, saveDefinition and
// restoreVersion. This is the only place where "the app changed" and "the
// index is stale" are the same fact. In the routes every new writer would be
// a new hole: besides the four app routes, the install and the upgrade of a
// Solution (projects/packaging/install.js, upgrade.js) and the AI builder
// (appStudio/builderTools/persistence.js) write a definition without ever
// passing an app route. Together that is ten call sites on three writers;
// appStudio/automationUsage.savePaths.test.js COUNTS them instead of naming
// one.
//
// ALSO around `setStudioAppPublished`, and since the closing round of P4 that
// is a deliberate reversal. That function freezes a COPY
// (`published_definition`) and does not touch the working definition — but
// the index is about the question "who breaks if I throw this automation
// away", and that is a question about PRODUCTION. Visitors run the published
// copy, so it counts: the reconciler builds the UNION of draft and published
// (appStudio/automationUsageSync.js), and then publishing and UNPUBLISHING do
// change what belongs in the index.
//
// Debounced and detached: it is an index, not an edit. A save does not wait
// for it and does not break on it.
function reindexAutomationUsage(appId) {
    if (!appId) return;
    try {
        dep('automationUsageSync')().reconcileAppAutomationUsageDetached(appId);
    } catch (err) { bestEffort('stores/studioApp/writers:reindexAutomationUsage', err); /* An index must never bring a write down. */ }
}

/**
 * The app's data zone (stores/lib/appTimeZone.mts) comes from its published copy, else its draft.
 * The engine caches it for a minute; a write that may change it drops this replica's copy at once,
 * so the next transaction computes days in the new zone. Other replicas follow within the minute.
 * @param {string} appId
 */
function forgetDataZone(appId) {
    if (!appId) return;
    try {
        const dbStore = dep('studioAppDbStore')();
        if (typeof dbStore.forgetTimeZone === 'function') dbStore.forgetTimeZone(appId);
    } catch (err) { bestEffort('stores/studioApp/writers:forgetDataZone', err); /* a cache must never bring a write down */ }
}

async function createStudioAppIndexed(args) {
    const app = await createStudioApp(args);
    reindexAutomationUsage(app && app.id);
    return app;
}

async function saveDefinitionIndexed(id, ownerId, definition, opts) {
    const out = await writers.saveDefinition(id, ownerId, definition, opts);
    // Only after a REAL write. A CAS conflict or an app that was not found
    // changed nothing, and then a scan is just work.
    if (out && out.ok) {
        reindexAutomationUsage(id);
        forgetDataZone(id);
    }
    return out;
}

/**
 * A definition rewrite inside another save's transaction (apps.js rewriteDefinitionWith). The
 * reindex is detached and debounced, so its pass reads after that transaction commits.
 * @param {import('pg').PoolClient} client
 * @param {string} id
 * @param {string} ownerId
 * @param {Parameters<typeof rewriteDefinitionWith>[3]} rewrite
 */
async function rewriteDefinitionWithIndexed(client, id, ownerId, rewrite) {
    const out = await rewriteDefinitionWith(client, id, ownerId, rewrite);
    if (out) {
        reindexAutomationUsage(id);
        forgetDataZone(id);
    }
    return out;
}

async function restoreVersionIndexed(appId, versionId, ownerId, opts) {
    const out = await writers.restoreVersion(appId, versionId, ownerId, opts);
    if (out && !out.refused) {
        reindexAutomationUsage(appId);
        forgetDataZone(appId);
    }
    return out;
}

/**
 * An older publication made live again changes the published half of the union, like a publish.
 * @param {string} appId @param {string} versionId @param {string} ownerId @param {import('./republish.mts').RepublishOptions} [opts]
 */
async function republishVersionIndexed(appId, versionId, ownerId, opts) {
    const out = await writers.republishVersion(appId, versionId, ownerId, opts);
    if (out && 'ok' in out) {
        reindexAutomationUsage(appId);
        forgetDataZone(appId);
    }
    return out;
}

async function setStudioAppPublishedIndexed(id, ...rest) {
    const out = await writers.setStudioAppPublished(id, ...rest);
    // Publishing changes the PUBLISHED half of the union, unpublishing takes
    // it away. Only after a real write: `false` means the app does not exist
    // or is not this owner's, and then nothing changed.
    if (out) {
        reindexAutomationUsage(id);
        forgetDataZone(id);
    }
    return out;
}

/**
 * Deleting cleans up the index. No FK — `automations` and `automation_usage`
 * belong to other stores — so without this a row stays behind that tells an
 * automation owner that a button they cannot see triggers their automation.
 * Awaited, unlike the reconcile: a purge racing the deletion could put the
 * rows back. Never throws (the purge catches itself).
 */
async function deleteStudioAppIndexed(id, ownerId, opts) {
    const out = await writers.deleteStudioApp(id, ownerId, opts);
    if (out) {
        await dep('automationUsageSync')().purgeAppAutomationUsage(id);
    }
    return out;
}

module.exports = {
    makeStudioAppWriters,
    writers,
    createStudioAppIndexed,
    saveDefinitionIndexed,
    rewriteDefinitionWithIndexed,
    restoreVersionIndexed,
    republishVersionIndexed,
    setStudioAppPublishedIndexed,
    deleteStudioAppIndexed,
};
