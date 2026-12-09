// @typecheck strict
/**
 * App Studio data routes: what the app's owner manages. Saved datasets,
 * the data model (schema) and the app's members with their roles. The
 * route table stays in routes/studioAppData.js. Split out of it;
 * behaviour unchanged.
 */

const log = require('../../telemetry/log');
const studioAppDataStore = require('../../stores/studioAppDataStore');
const rlsGateway = require('../../appStudio/rlsGateway');
const { validateDataModel, canonicalizeIndexRefs } = require('../../appStudio/dataModel');
const { loadOwnedApp, handleErr } = require('./appDataContext');
const { bestEffort } = require('../../utils/bestEffort');
const { validateDatasetParams } = require('../../appStudio/datasetParams.mts');
const { engineFieldsOf, saveByMoving, ANSWERED } = require('./appDataMove.mts');
const { importTargetsOf } = require('../../appStudio/emptyAppData.mts');

/**
 * A descriptor's parameters checked before it is stored: answered 422 here and
 * true when they are wrong. A descriptor without parameters always passes.
 * @param {import('express').Response} res
 * @param {unknown} descriptor
 */
function refuseBadParams(res, descriptor) {
    const errors = validateDatasetParams(descriptor);
    if (!errors.length) return false;
    res.status(422).json({ error: 'Dataset parameters failed validation', errors });
    return true;
}

/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function listDatasets(req, res) {
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;
        const datasets = await studioAppDataStore.listDatasets(app.id, app.userId);
        res.json({ datasets });
    } catch (err) { handleErr(res, err, 'datasets.list'); }
}

/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function createDataset(req, res) {
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;
        const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
        if (refuseBadParams(res, body.descriptor)) return;
        const dataset = await studioAppDataStore.createDataset(app.id, app.userId, {
            name: typeof body.name === 'string' ? body.name : undefined,
            tableId: typeof body.tableId === 'string' ? body.tableId : null,
            source: (body.source && typeof body.source === 'object') ? body.source : {},
            descriptor: (body.descriptor && typeof body.descriptor === 'object') ? body.descriptor : {},
            cacheTtlSeconds: Number.isFinite(body.cacheTtlSeconds) ? body.cacheTtlSeconds : undefined,
        });
        res.json({ success: true, dataset });
    } catch (err) { handleErr(res, err, 'datasets.create'); }
}

/**
 * @param {import('express').Request<{ id: string, datasetId: string }>} req
 * @param {import('express').Response} res
 */
async function updateDataset(req, res) {
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;
        const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
        if (body.descriptor !== undefined && refuseBadParams(res, body.descriptor)) return;
        const updates = {};
        if (body.name !== undefined) updates.name = body.name;
        if (body.tableId !== undefined) updates.tableId = body.tableId;
        if (body.source !== undefined) updates.source = body.source;
        if (body.descriptor !== undefined) updates.descriptor = body.descriptor;
        if (body.cacheTtlSeconds !== undefined) updates.cacheTtlSeconds = body.cacheTtlSeconds;
        const dataset = await studioAppDataStore.updateDataset(req.params.datasetId, app.id, app.userId, updates);
        if (!dataset) return res.status(404).json({ error: 'Dataset not found' });
        // Descriptor/source edits change the query — drop stale cached results.
        try { await studioAppDataStore.invalidateCache(req.params.datasetId); } catch (err) { bestEffort('routes/studio/appDataAdmin:updateDataset', err); /* advisory */ }
        res.json({ success: true, dataset });
    } catch (err) { handleErr(res, err, 'datasets.update'); }
}

/**
 * @param {import('express').Request<{ id: string, datasetId: string }>} req
 * @param {import('express').Response} res
 */
async function deleteDataset(req, res) {
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;
        const ok = await studioAppDataStore.deleteDataset(req.params.datasetId, app.id, app.userId);
        if (!ok) return res.status(404).json({ error: 'Dataset not found' });
        res.json({ success: true });
    } catch (err) { handleErr(res, err, 'datasets.delete'); }
}

/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function getSchema(req, res) {
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;
        // reconcile: lazily heals a SQLite-ahead-of-Postgres drift window on
        // editor open (best-effort inside the store — never fails the read).
        const meta = await studioAppDataStore.getDataModel(app.id, app.userId, { reconcile: true });
        res.json({
            model: meta ? meta.model : null,
            modelVersion: meta ? meta.modelVersion : 0,
            // Where the data is, and per field why its move to Postgres failed (appDataMove.mts).
            ...(await engineFieldsOf(app)),
        });
    } catch (err) { handleErr(res, err, 'schema.get'); }
}

/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function putSchema(req, res) {
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;
        const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
        if (!body.model || typeof body.model !== 'object' || Array.isArray(body.model)) {
            return res.status(400).json({ error: 'model (object) is required' });
        }
        // An index that still names a removed field must not refuse the save of that removal.
        const { model } = canonicalizeIndexRefs(body.model);

        // Shape validation first, then every declared rowFilter must translate to
        // the bounded SQL subset (the ONLY free-form input a data model carries).
        const { errors } = validateDataModel(model);
        /** @type {string[]} */
        const rowFilterErrors = [];
        // Advice about a rule that is valid (viewer.orgId over viewer.organizationId): sent back
        // with the save, never a reason to refuse it.
        /** @type {string[]} */
        const rowFilterWarnings = [];
        for (const t of (Array.isArray(model.tables) ? model.tables : [])) {
            const rf = t && t.access && typeof t.access.rowFilters === 'object' ? t.access.rowFilters : null;
            if (!rf) continue;
            for (const roleKey of Object.keys(rf)) {
                const { ok, errors: rfErr } = rlsGateway.validateRowFilter(rf[roleKey], t);
                if (!ok) rowFilterErrors.push(`table "${t.key}" role "${roleKey}": ${rfErr.join('; ')}`);
                for (const w of rlsGateway.rowFilterWarnings(rf[roleKey], t)) rowFilterWarnings.push(`table "${t.key}" role "${roleKey}": ${w}`);
            }
        }
        const allErrors = [...errors, ...rowFilterErrors];
        if (allErrors.length) return res.status(422).json({ error: 'Data model failed validation', errors: allErrors });

        // An app whose data is not on Postgres yet on a Postgres server: the save moves it.
        const moved = await saveByMoving(res, app, model, body);
        if (moved === ANSWERED) return;

        const onUnconvertible = body.onUnconvertible === 'clear' ? 'clear' : 'refuse';
        // A dry run answers what the save would do to the rows; nothing is written.
        if (!moved && body.dryRun === true) {
            const preview = await studioAppDataStore.previewDataModelChange(app.id, app.userId, model, { onUnconvertible });
            if (!preview.ok) return res.status(422).json({ error: 'Data model failed validation', errors: preview.errors || [] });
            // The dry run answers what the save would: a type change it cannot convert is refused.
            if (preview.report && preview.report.unsupported.length) {
                migrationRefusal(res, { conversionUnsupported: true, conversions: preview.report.unsupported });
                return;
            }
            return res.json({ dryRun: true, currentVersion: preview.currentVersion, report: preview.report });
        }
        const expectedVersion = Number.isInteger(body.expectedVersion) ? body.expectedVersion : null;
        const result = moved || await studioAppDataStore.saveDataModel(app.id, app.userId, model, { expectedVersion, convertTypes: true, onUnconvertible });
        if (migrationRefusal(res, result)) return;
        if (result.invalid) return res.status(422).json({ error: 'Data model failed validation', errors: result.errors });
        if (result.notFound) return res.status(404).json({ error: 'App not found' });
        if (result.conflict) {
            return res.status(409).json({
                error: 'The data model changed since you loaded it',
                conflict: true,
                currentVersion: result.currentVersion,
                model: result.model,
            });
        }
        // Saving the model is what SCHEDULES a connector's table fill. Without
        // this a newly configured sync had no state row, so the background job —
        // which selects on next_run_at — could never see it, and the table stayed
        // empty until someone opened the app or pressed "Refresh now".
        // Best-effort: the model is already committed, and a missed seed is
        // recovered by the next save or by opening the app.
        try {
            const synced = (Array.isArray(model.connectors) ? model.connectors : [])
                .filter(/** @param {{ id?: string, sync?: { tableId?: string } } | null} c */ (c) => c && c.sync && c.sync.tableId)
                .map(/** @param {{ id?: string }} c */ (c) => c.id);
            await studioAppDataStore.reconcileSyncStates(app.id, app.userId, synced);
            // A file import whose table was deleted (or made anew) has nothing of its files left in it.
            await studioAppDataStore.forgetImportsOfGoneTables(app.id, importTargetsOf(model));
        } catch (e) {
            log.warn(`[StudioAppData] sync scheduling failed for app ${app.id}: ${/** @type {Error} */ (e).message}`);
        }

        res.json({
            success: true, version: result.version, report: result.report,
            ...(moved ? { moved: true } : {}),
            ...(rowFilterWarnings.length ? { warnings: rowFilterWarnings } : {}),
        });
    } catch (err) { handleErr(res, err, 'schema.put'); }
}

/**
 * The save's own refusals, answered here (handleErr drops an HttpError's
 * details): 422 conversion_refused with the counted conversions, 422
 * migration_failed with the fixed reason. True when answered.
 * @param {import('express').Response} res
 * @param {{ conversionRefused?: boolean, conversionUnsupported?: boolean, conversions?: unknown[], migrationFailed?: boolean, failure?: { message?: string } }} result
 */
function migrationRefusal(res, result) {
    if (result && result.conversionRefused) {
        res.status(422).json({ error: 'Some values cannot be converted to the new field type', code: 'conversion_refused', conversions: result.conversions });
        return true;
    }
    if (result && result.conversionUnsupported) {
        res.status(422).json({
            error: 'A field cannot change to this type in place. Only text and select, text and number, and whole and decimal numbers convert into each other. Add a new field with the new type instead.',
            code: 'conversion_unsupported',
            conversions: result.conversions,
        });
        return true;
    }
    if (result && result.migrationFailed) {
        res.status(422).json({ error: result.failure && result.failure.message ? result.failure.message : 'The database refused the change.', code: 'migration_failed', failure: result.failure });
        return true;
    }
    return false;
}

/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function listMembers(req, res) {
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;
        const members = await studioAppDataStore.listMembers(app.id, app.userId);
        res.json({ members });
    } catch (err) { handleErr(res, err, 'members.list'); }
}

/**
 * @param {import('express').Request<{ id: string }>} req
 * @param {import('express').Response} res
 */
async function addMember(req, res) {
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;
        const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
        const memberUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
        const roleKey = typeof body.roleKey === 'string' && body.roleKey ? body.roleKey : 'member';
        if (!memberUserId) return res.status(400).json({ error: 'userId is required' });

        // A member's role must exist in the data model (plus the built-in
        // 'member' fallback) — a typo'd/deleted role would otherwise sit in the
        // membership table and silently resolve to the tables' default access.
        const meta = await studioAppDataStore.getDataModel(app.id, app.userId);
        const modelRoles = (meta && meta.model && Array.isArray(meta.model.roles)) ? meta.model.roles : [];
        const validRoles = [...new Set([
            ...modelRoles.map(/** @param {{ key?: string } | null} r */ (r) => r && r.key).filter(/** @param {string} k */ (k) => typeof k === 'string' && k),
            'member',
        ])];
        if (!validRoles.includes(roleKey)) {
            return res.status(422).json({ error: 'invalid_role', roleKey, validRoles });
        }

        const member = await studioAppDataStore.addMember(app.id, app.userId, memberUserId, roleKey);
        if (!member) return res.status(404).json({ error: 'App not found' });
        res.json({ success: true, member });
    } catch (err) { handleErr(res, err, 'members.add'); }
}

/**
 * @param {import('express').Request<{ id: string, userId: string }>} req
 * @param {import('express').Response} res
 */
async function removeMember(req, res) {
    try {
        const app = await loadOwnedApp(req, res);
        if (!app) return;
        const ok = await studioAppDataStore.removeMember(app.id, app.userId, req.params.userId);
        if (!ok) return res.status(404).json({ error: 'App not found' });
        res.json({ success: true });
    } catch (err) { handleErr(res, err, 'members.remove'); }
}

module.exports = { listDatasets, createDataset, updateDataset, deleteDataset, getSchema, putSchema, listMembers, addMember, removeMember };
