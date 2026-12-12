// @typecheck strict
/**
 * Small helpers the Studio app routes share (routes/studioApps/).
 *
 * The managed-part label, the client-error rethrow, the row sanitiser and the
 * loaders validate.js cross-checks a definition against.
 */

const log = require('../../telemetry/log');
const studioAppDataStore = require('../../stores/studioAppDataStore');
// `managed` on GET /:id: which Solution stage, if any, owns this app.
const managedParts = require('../../stores/managedPartsDefault');
const solutionStageStore = require('../../stores/solutionStageStore');

/**
 * `managed: null | {solutionId, solutionName, stage, releaseSeq, devRef}` for
 * an app of a Solution stage (design 5.3); the client never derives it. The
 * cached stage lookup answers the common case (no stage) without a query. A
 * failed read is null: it labels the builder, it decides nothing (the store
 * refuses a managed write on its own).
 * @param {{ id: string, projectId?: string | null } | null} app
 */
async function managedOf(app) {
    if (!app || !app.projectId) return null;
    try {
        if (!await managedParts.managedInfo(app.projectId)) return null;
        return await solutionStageStore.managedPayloadFor({ projectId: app.projectId, kind: 'app', entityId: app.id });
    } catch (e) {
        log.warn(`[StudioApps] managed lookup failed for ${app.id}: ${/** @type {Error} */ (e).message}`);
        return null;
    }
}

// Ceiling on the directory category (APPS-04). Not a validation of the value —
// the org's closed list is what decides that, and it does not live here yet —
// only a ceiling, so a pasted paragraph can never become a filter pill.
const MAX_CATEGORY_LEN = 64;

// The store never puts builder_session on app rows, but strip it anyway so a
// future store change can't silently start leaking the AI chat snapshot.
/**
 * @template {Record<string, unknown>} T
 * @param {T} app
 */
function sanitizeAppRow(app) {
    if (!app || typeof app !== 'object') return app;
    const { builderSession, builder_session, ...rest } = app;
    return rest;
}

// Owner's automations in the shape validate.js expects for opts.ownedAutomations:
// the one lookup the AI builder's app_finalize uses too (appStudio/ownedAutomations.mts).
const { loadOwnedAutomations } = require('../../appStudio/ownedAutomations.mts');

// The app's data model and dataset ids in the shape that validate.js expects for
// opts.dataModel/opts.datasets (data-reference cross-checks). `model` is null
// when the app has no data model yet — validate then treats every table reference
// as unknown, which is exactly right.
//
// `datatables` is the third: without that list `binding.unknown_datatable` was
// unreachable (no caller filled opts.datatables), and every binding on a linked table got on every save the warning
// `binding.datatable_unverified` that the author could never resolve — while
// an app with a datatableId that points nowhere published cleanly and broke only at the first read.
/**
 * @param {string} appId
 * @param {string} ownerId
 */
async function loadDataRefs(appId, ownerId) {
    const meta = await studioAppDataStore.getDataModel(appId, ownerId);
    const datasets = await studioAppDataStore.listDatasets(appId, ownerId);
    return {
        dataModel: (meta && meta.model) ? meta.model : null,
        datasets: (datasets || []).map(d => d.id),
        datatables: await require('../../appStudio/datatableSource').listOwnerDatatableIds(ownerId),
        // The app's uploaded files, for the `asset.missing` warning; a failed read leaves them unchecked.
        assetIds: await require('../../appStudio/appAssetStore.mts').listAssetIds({ id: appId, userId: ownerId })
            .catch((/** @type {unknown} */ e) => require('../../utils/bestEffort').fallback('usecases/studioApps/appHelpers:assetIds', e, undefined)),
    };
}

/**
 * The rows of the Studio gallery: each app sanitised, with the caller's part in building it and its
 * storage use (dbRatio is computed here, so the client never needs the cap). Best-effort: a size
 * lookup hiccup drops the usage, never the app list.
 * @template {{ id: string }} A
 * @param {A[]} apps
 * @param {(app: A) => 'owner' | 'builder'} roleOf
 */
async function galleryRows(apps, roleOf) {
    const studioAppQuota = require('../../appStudio/studioAppQuota');
    const { DATA_LIMITS } = require('../../appStudio/dataModel');
    /** @type {Record<string, number>} */
    let sizes = {};
    try { sizes = await studioAppQuota.appDbSizes(apps.map((a) => a.id)); } catch (err) { require('../../utils/bestEffort').fallback('routes/studioApps/crud:anon', err); /* usage optional */ }
    const cap = DATA_LIMITS.MAX_DB_BYTES;
    return apps.map((a) => {
        const dbBytes = sizes[a.id] || 0;
        return { ...sanitizeAppRow(a), buildRole: roleOf(a), usage: { dbBytes, dbRatio: cap > 0 ? dbBytes / cap : 0 } };
    });
}

module.exports = {
    galleryRows,
    managedOf,
    MAX_CATEGORY_LEN,
    sanitizeAppRow,
    loadOwnedAutomations,
    loadDataRefs,
};
