// @typecheck
/**
 * Install the APPS, each with its own data model (F13).
 */

'use strict';

const { clone, resolveRefs } = require('../refs');
const { writeOpts } = require('../context');
const { isDataModelNewer, dataModelNewerMessage } = require('../../../../core/dataEngine/dataModel/modelVersion.mts');

/**
 * An app's own tables (F13): the SHAPE capture read from
 * `studio_app_data_meta.model`, written through the store's own save path so
 * the physical schema is created the way an edit in App Studio creates it.
 *
 * A table that reads a Studio datatable this bundle carries arrives pointing
 * at the copy installed a moment ago (`$ref`). One that read a table outside
 * the bundle arrives with `datatableId: null`: it is left out and named,
 * because a linked table with no table behind it is a model the validator
 * refuses, and the installer links it in the app's data settings. A model that
 * still does not save is reported, never fatal: the app itself is installed.
 */
async function installAppDataModel(appId, entity, ctx, report) {
    if (!entity.dataModel || typeof entity.dataModel !== 'object' || Array.isArray(entity.dataModel)) return;
    const holder = { dataModel: clone(entity.dataModel) };
    const unresolved = [];
    resolveRefs('app', holder, ctx.refMap, unresolved);
    for (const ref of [...new Set(unresolved)]) {
        report.warnings.push(`A reference to "${ref}" in the data model of "${entity.name}" could not be connected — whatever it pointed at was not installed.`);
    }
    const model = holder.dataModel;
    const tables = Array.isArray(model.tables) ? model.tables : [];
    const unlinked = tables.filter(t => t && typeof t.source === 'object' && t.source !== null
        && (typeof t.source.datatableId !== 'string' || !t.source.datatableId));
    if (unlinked.length) {
        model.tables = tables.filter(t => !unlinked.includes(t));
        report.warnings.push(`"${entity.name}" reads ${unlinked.length} table(s) from outside this Solution (${unlinked.map(t => `"${t.key || t.id}"`).join(', ')}). They were left out: link them in the app's data settings.`);
    }
    try {
        const out = await require('../../../../stores/studioAppDataStore')
            .saveDataModel(appId, ctx.ownerId, model, { ...(ctx.dataModelOptions || {}), ...writeOpts(ctx) });
        if (out && out.ok === false) {
            const why = Array.isArray(out.errors) && out.errors.length ? out.errors.join(' ') : 'it was refused';
            report.warnings.push(`The data model of "${entity.name}" could not be set up (${why}). The app is installed without its own tables.`);
        }
    } catch (err) {
        report.warnings.push(`The data model of "${entity.name}" could not be set up: ${/** @type {Error} */ (err).message}`);
    }
}

/**
 * Whether an app part may be installed at all, before anything of it is written, and what the
 * definition gate found. The definition is stored and stamped as given; the gate only says
 * whether, and what it found. A part without a definition gets the store's empty app, as it always
 * did: there is nothing to gate. A data model a newer installation wrote refuses the part too.
 * Throws the refusal; answers the findings (errors only: a warning can name an id canonicalize
 * would generate, which differs per call).
 */
function gateAppPart(entity) {
    const { gateDefinition } = require('../../../appDefinitionGate.mts');
    const gate = entity.definition == null ? null : gateDefinition(entity.definition);
    if (gate && gate.verdict === 'refuse') throw new Error(gate.errors[0].message);
    if (isDataModelNewer(entity.dataModel)) throw new Error(dataModelNewerMessage(entity.dataModel));
    return gate && gate.verdict === 'warn' ? { errors: gate.errors } : null;
}

/**
 * What travels with the app besides its definition and data model: the app parts of App Studio's
 * register (appStudio/appParts.mts, the tests with their revisions), decided again on the way in.
 * Never fatal: the app is installed, and what did not land is said.
 * @param {string} appId
 * @param {Record<string, unknown>} entity
 */
async function installAppPartsOf(appId, entity, ctx, report) {
    try {
        const { installAppParts } = require('../../../../core/featureModules').featureModule('appStudio/appParts');
        const out = await installAppParts(appId, entity, entity.definition, ctx.ownerId);
        report.warnings.push(...out.warnings.map((w) => `"${entity.name}": ${w}`));
    } catch (err) {
        report.warnings.push(`The tests of "${entity.name}" could not be installed: ${/** @type {Error} */ (err).message}`);
    }
}

async function installApps(entities, ctx, report) {
    if (!ctx.can('app_studio')) {
        for (const e of entities) report.skipped.push({ ref: e.ref, kind: 'app', why: 'App Studio is not part of this plan.', permanent: true });
        return;
    }
    const studioAppStore = require('../../../../stores/studioAppStore');
    const { appCopyNotes } = require('../../../appDefinitionGate.mts');
    for (const entity of entities) {
        try {
            const findings = gateAppPart(entity);
            const created = await studioAppStore.createStudioApp({
                userId: ctx.ownerId,
                organizationId: ctx.organizationId,
                name: entity.name || 'Untitled app',
                description: entity.description || '',
                icon: entity.icon || null,
                accentColor: entity.accentColor || null,
                definition: clone(entity.definition),
            });
            await studioAppStore.setAppProject(created.id, ctx.ownerId, ctx.projectId);
            ctx.refMap.set(entity.ref, created.id);
            await installAppDataModel(created.id, entity, ctx, report);
            await installAppPartsOf(created.id, entity, ctx, report);
            await ctx.stamp({ ref: entity.ref, kind: 'app', entityId: created.id, payload: entity.definition });
            report.installed.apps.push({ ref: entity.ref, id: created.id, name: entity.name, ...(findings ? { findings } : {}) });
            report.warnings.push(...appCopyNotes(entity.name, entity.definition));
        } catch (err) {
            report.skipped.push({ ref: entity.ref, kind: 'app', why: /** @type {Error} */ (err).message });
        }
    }
}

module.exports = { installAppDataModel, installAppPartsOf, installApps };
