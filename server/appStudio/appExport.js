// @typecheck strict

const { captureAppDataModel } = require('../core/packaging/scrub');
const { APP_FORMAT, APP_SCHEMA_VERSION, sanitizeAppImport } = require('./appPortability');
const { validateDataModel } = require('./dataModel');
const { isObject } = require('./portabilityClaims');
const { envelopeVersionFor } = require('./schemaSince.mts');
const { exportFilename } = require('./templatePortability');
const { collectPortableAssets } = require('./portableAssetStore.mts');
const { captureAppParts, pickParts } = require('./appParts.mts');
const studioAppDataStore = require('../stores/studioAppDataStore');

/** @param {unknown} model */
function localIdsBySource(model) {
    const tables = isObject(model) && Array.isArray(model.tables) ? model.tables : [];
    const ids = new Map(tables.filter((table) => table.source?.datatableId)
        .map((table) => [table.source.datatableId, table.id]));
    for (const table of tables) ids.delete(table.id);
    return ids;
}

/** @param {{ name: string, sync?: { schedule?: unknown, refreshOnView?: boolean } }[]} connectors @param {string[]} warnings */
function disableAutomaticConnectorSync(connectors, warnings) {
    for (const { name, sync } of connectors) {
        if (!sync?.schedule && !sync?.refreshOnView) continue;
        delete sync.schedule;
        delete sync.refreshOnView;
        warnings.push(`Automatic sync for “${name}” can be set up again after import.`);
    }
}

/** @param {unknown} model @param {string[]} warnings */
function portableModel(model, warnings) {
    const copy = captureAppDataModel(model);
    if (!copy) return null;

    // Older linked schemas can name a relation target by its source datatable ID.
    const localIds = localIdsBySource(model);
    for (const table of copy.tables ?? []) {
        if (table.source?.kind !== 'datatable') continue;
        delete table.source;
        for (const field of table.fields ?? []) {
            const target = localIds.get(field.relation?.table);
            if (field.type === 'relation' && target) field.relation.table = target;
        }
        warnings.push(`“${table.name}” will be imported as an empty local table.`);
    }
    disableAutomaticConnectorSync(copy.connectors ?? [], warnings);
    return copy;
}

/**
 * Read the draft, its schema, saved query descriptors, design assets and the app
 * parts of the register (appParts.mts: the tests). The archive writer has no
 * record, dataset cache or row attachment reader.
 * @param {{ id: string, userId: string, name: string, description?: string, icon?: string | null, accentColor?: string | null, definition: unknown }} app
 */
async function exportStudioApp(app) {
    const [modelMeta, datasets, files, carried] = await Promise.all([
        studioAppDataStore.getDataModel(app.id, app.userId),
        studioAppDataStore.listDatasets(app.id, app.userId),
        collectPortableAssets(app, app.definition),
        // The app parts of the register (the tests, with their revisions).
        captureAppParts(app.id),
    ]);
    const warnings = [...files.left.map((reason) => `Uploaded file left out: ${reason}.`), ...carried.warnings];
    const dataModel = portableModel(modelMeta?.model, warnings);
    const captured = sanitizeAppImport({
        format: APP_FORMAT,
        schemaVersion: APP_SCHEMA_VERSION,
        app: { name: app.name, description: app.description, icon: app.icon, accentColor: app.accentColor },
        template: { definition: app.definition, dataModel, datasets, assets: files.assets, ...carried.parts },
    });
    if (!captured.template) return { ok: false, errors: captured.errors };

    const { definition, dataModel: model, datasets: queries, assets } = captured.template;
    const errors = model ? validateDataModel(model).errors : [];
    if (errors.length) return { ok: false, errors };
    if (captured.report?.requires.some((/** @type {{ kind: string }} */ requirement) => requirement.kind !== 'connector')) {
        warnings.push('Reconnect referenced automations, knowledge bases or approvers after importing.');
    }

    return {
        ok: true,
        envelope: {
            format: APP_FORMAT,
            schemaVersion: envelopeVersionFor(APP_SCHEMA_VERSION, [definition]),
            app: captured.app,
            template: { definition, dataModel: model, datasets: queries, assets, ...pickParts(captured.template) },
        },
        filename: exportFilename({ title: app.name }),
        warnings: [...warnings, ...captured.warnings],
    };
}

module.exports = { exportStudioApp };
