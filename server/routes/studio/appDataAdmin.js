// @typecheck strict
/**
 * App Studio data routes: what the app's owner manages. Saved datasets,
 * the data model (schema) and the app's members with their roles. The
 * route table stays in routes/studioAppData.js. Split out of it;
 * behaviour unchanged.
 */

const log = require('../../telemetry/log');
const studioAppDataStore = require('../../stores/studioAppDataStore');
const { isAssignableRole } = require('../../stores/studioAppData/roleAssignment.mts');
const rlsGateway = require('../../appStudio/rlsGateway');
const { previewRuleChanges } = require('../../stores/studioAppData/rulePreview.mts');
const { validateDataModel, canonicalizeIndexRefs, withNeededVersion } = require('../../appStudio/dataModel');
const { loadOwnedApp, handleErr } = require('./appDataContext');
const { sessionUser } = require('../../core/http/sessionUser');
const { bestEffort } = require('../../utils/bestEffort');
const { validateDatasetParams } = require('../../appStudio/datasetParams.mts');
const { engineFieldsOf, saveByMoving, ANSWERED } = require('./appDataMove.mts');
const { importTargetsOf } = require('../../appStudio/emptyAppData.mts');
const { isDataModelNewer, dataModelNewerBody } = require('../../core/dataEngine/dataModel/modelVersion.mts');
const { definitionForViewer } = require('../../appStudio/codePolicy.mts');
const { hiddenMeasuresByRole } = require('../../core/dataEngine/measures/measureAccess.mts');
const { isMeasureDescriptor, measureDescriptorErrors } = require('../../appStudio/measureDataset.mts');
const { canonicalMeasureSave } = require('../../appStudio/measureSave.mts');
const { legacyVariantFold } = require('../../appStudio/measureVariantFold.mts');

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
 * A dataset descriptor the save refuses (422): a measure query that does not compile over the
 * app's data model (appStudio/measureDataset.mts), or the parameters of an aggregation.
 * @param {import('express').Response} res
 * @param {{ id: string, userId: string }} app
 * @param {unknown} descriptor
 */
async function refuseBadDescriptor(res, app, descriptor) {
    if (!isMeasureDescriptor(descriptor)) return refuseBadParams(res, descriptor);
    const meta = await studioAppDataStore.getDataModel(app.id, app.userId);
    const errors = measureDescriptorErrors(meta ? meta.model : { tables: [] }, descriptor);
    if (!errors.length) return false;
    res.status(422).json({ error: 'The measure query does not read', errors });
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
        if (await refuseBadDescriptor(res, app, body.descriptor)) return;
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
        if (body.descriptor !== undefined && await refuseBadDescriptor(res, app, body.descriptor)) return;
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
        const measures = meta && meta.model && Array.isArray(meta.model.measures) && meta.model.measures.length > 0;
        res.json({
            model: meta ? meta.model : null,
            modelVersion: meta ? meta.modelVersion : 0,
            // Per role, the measures it may not see: the server's own rule (measureAccess.mts), so
            // the editor shows what the read does.
            ...(measures ? { hiddenMeasures: hiddenMeasuresByRole(meta.model) } : {}),
            // The variants earlier versions saved as datasets, read as switches of their measure
            // (appStudio/measureVariantFold.mts): nothing stored changes.
            ...(measures ? { legacyVariants: legacyVariantFold(meta.model, await studioAppDataStore.listDatasets(app.id, app.userId)) } : {}),
            // Where the data is, and per field why its move to Postgres failed (appDataMove.mts).
            ...(await engineFieldsOf(app)),
        });
    } catch (err) { handleErr(res, err, 'schema.get'); }
}

/**
 * Every declared rowFilter must translate to the bounded SQL subset (the ONLY free-form input a
 * data model carries): the errors refuse the save. The warnings are advice about a rule that is
 * valid (viewer.orgId over viewer.organizationId): sent back with the save, never a reason to
 * refuse it.
 * @param {{ tables?: unknown }} model
 * @returns {{ errors: string[], warnings: string[] }}
 */
function rowFilterCheck(model) {
    /** @type {string[]} */
    const errors = [];
    /** @type {string[]} */
    const warnings = [];
    for (const t of (Array.isArray(model.tables) ? model.tables : [])) {
        const rf = t && t.access && typeof t.access.rowFilters === 'object' ? t.access.rowFilters : null;
        if (!rf) continue;
        for (const roleKey of Object.keys(rf)) {
            const { ok, errors: rfErr } = rlsGateway.validateRowFilter(rf[roleKey], t);
            if (!ok) errors.push(`table "${t.key}" role "${roleKey}": ${rfErr.join('; ')}`);
            for (const w of rlsGateway.rowFilterWarnings(rf[roleKey], t)) warnings.push(`table "${t.key}" role "${roleKey}": ${w}`);
        }
    }
    return { errors, warnings };
}

/**
 * Report the effect of saving without writing anything. Rule previews can
 * include record data, so only the owner may request them.
 * @param {import('express').Response} res
 * @param {{ id: string, userId: string }} app
 * @param {Record<string, unknown>} model
 * @param {{ onUnconvertible: 'clear' | 'refuse', includeRules: boolean }} options
 */
async function previewSchema(res, app, model, { onUnconvertible, includeRules }) {
    const preview = await studioAppDataStore.previewDataModelChange(app.id, app.userId, model, { onUnconvertible });
    if (!preview.ok) return res.status(422).json({ error: 'Data model failed validation', errors: preview.errors || [] });
    if (preview.report && preview.report.unsupported.length) {
        migrationRefusal(res, { conversionUnsupported: true, conversions: preview.report.unsupported });
        return;
    }
    const rulePreview = includeRules
        ? await previewRuleChanges(app, model, studioAppDataStore.getDataModel)
        : undefined;
    return res.json({ dryRun: true, currentVersion: preview.currentVersion, report: preview.report, rulePreview });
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
        // A model a newer installation wrote: refused before anything is read or written.
        if (isDataModelNewer(body.model)) return res.status(422).json(dataModelNewerBody(body.model));
        // An index that still names a removed field must not refuse the save of that removal.
        // A measure or calendar made by hand is stored as the builder stores it (measureSave.mts).
        const canonical = canonicalMeasureSave(canonicalizeIndexRefs(body.model).model);
        const model = body.model.businessRules ? withNeededVersion(canonical) : canonical;

        // Shape validation first, then every declared rowFilter must translate to
        // the bounded SQL subset (the ONLY free-form input a data model carries).
        const { errors } = validateDataModel(model);
        const { errors: rowFilterErrors, warnings: rowFilterWarnings } = rowFilterCheck(model);
        const allErrors = [...errors, ...rowFilterErrors];
        if (allErrors.length) return res.status(422).json({
            error: 'Data model failed validation', errors: allErrors,
            ...(body.model.businessRules ? { code: 'business_rule_invalid' } : {}),
        });
        // A new or changed link to a Studio table needs the saver's own grade on that table.
        const linkRefused = await require('../../appStudio/linkedTables').linkRefusal({ model, appId: app.id, ownerId: app.userId, saverId: sessionUser(req).id });
        if (linkRefused) return res.status(linkRefused.status).json(linkRefused.body);

        // An app whose data is not on Postgres yet on a Postgres server: the save moves it.
        const moved = await saveByMoving(res, app, model, body);
        if (moved === ANSWERED) return;

        const onUnconvertible = body.onUnconvertible === 'clear' ? 'clear' : 'refuse';
        if (!moved && body.dryRun === true) {
            const includeRules = !!body.model.businessRules && sessionUser(req).id === app.userId;
            return await previewSchema(res, app, model, { onUnconvertible, includeRules });
        }
        const expectedVersion = Number.isInteger(body.expectedVersion) ? body.expectedVersion : null;
        const goLive = { acks: body.goLiveAcks || [], reasons: body.removedNameReasons || [], actorId: sessionUser(req).id };
        const result = moved || await studioAppDataStore.saveDataModel(app.id, app.userId, model, {
            expectedVersion, convertTypes: true, onUnconvertible, goLive, activateBusinessRules: body.activateBusinessRules === true,
        });
        if (migrationRefusal(res, result)) return;
        if (result.invalid) return res.status(422).json({ error: 'Data model failed validation', code: result.code, errors: result.errors });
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
            ...(body.activateBusinessRules && result.model ? { model: result.model } : {}),
            // The save rewrote the definition (what it refers to changed): the editor adopts and
            // draws it, so it goes through the code switch of the app's organisation.
            ...('definitionVersion' in result && typeof result.definitionVersion === 'number'
                ? { definitionVersion: result.definitionVersion, definition: await definitionForViewer(result.definition, app.organizationId) } : {}),
            ...(moved ? { moved: true } : {}),
            ...(rowFilterWarnings.length ? { warnings: rowFilterWarnings } : {}),
        });
    } catch (err) {
        if (goLiveRefusal(res, err)) return;
        handleErr(res, err, 'schema.put');
    }
}

/**
 * The check before publication refused the save (appStudio/goLive/modelGate.mts): its code,
 * sentence and lines go back whole (handleErr drops the details), so the dialog can show them
 * and send the acknowledgements. True when answered.
 * @param {import('express').Response} res
 * @param {unknown} err
 */
function goLiveRefusal(res, err) {
    const e = /** @type {{ status?: number, code?: string, message?: string, details?: unknown }} */ (err || {});
    if (typeof e.code !== 'string' || !e.code.startsWith('golive.') || typeof e.status !== 'number') return false;
    res.status(e.status).json({ error: e.message, code: e.code, goLive: e.details || null });
    return true;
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
            ...modelRoles.map(/** @param {{ key?: string } | null} r */ (r) => r && r.key).filter(isAssignableRole),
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
