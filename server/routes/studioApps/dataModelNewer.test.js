/**
 * A data model written by a newer install (a modelVersion above what this one reads) on the
 * routes that create an app or store a template: a template, an app archive and a template file
 * are refused with 422 data_model_newer before anything exists, and nothing is written.
 *
 * Run: cd server && node --test routes/studioApps/dataModelNewer.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'validation-test-session-secret-000000';

const test = require('node:test');
const assert = require('node:assert');
const { DATA_MODEL_VERSION } = require('../../core/dataEngine/dataModel/vocabularySince.js');
const { TEMPLATES } = require('../../appStudio/templates');
const h = require('../../testUtils/routeHarness');
const { emptyDefinition } = require('../../appStudio/componentSpecs');
const { APP_FORMAT, APP_SCHEMA_VERSION } = require('../../appStudio/appPortability');
const { EXPORT_FORMAT: TEMPLATE_FORMAT, EXPORT_SCHEMA_VERSION: TEMPLATE_SCHEMA_VERSION } = require('../../appStudio/templatePortability');

const isWrite = (sql) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql);
const { db, api } = h.routeUnderTest(test, '/api/studio-apps', () => require('../studioApps'), {
    gates: { resolveUserOrgIds: async () => new Set(['org1']) },
});
const writes = () => db.queries.filter(isWrite);

const newerModel = (model) => ({ ...model, modelVersion: DATA_MODEL_VERSION + 1 });

test('create from a template whose data model is newer: 422 data_model_newer, no app is created', async () => {
    const index = TEMPLATES.findIndex((t) => t && t.dataModel && Array.isArray(t.dataModel.tables) && t.dataModel.tables.length);
    assert.ok(index >= 0, 'a built-in template with tables');
    const original = TEMPLATES[index];
    TEMPLATES[index] = { ...original, dataModel: newerModel(original.dataModel) };
    try {
        await db.settle();
        const res = await api.call('POST', '/api/studio-apps', { body: { name: 'Later', templateId: original.id } });
        assert.strictEqual(res.status, 422, JSON.stringify(res.body));
        assert.strictEqual(res.body.code, 'data_model_newer');
        assert.match(res.body.error, /newer version of Bee Flow/);
        assert.deepStrictEqual(writes(), []);
    } finally {
        TEMPLATES[index] = original;
    }
});

/** @param {{ status: number, body: { code?: string, error?: string } }} res */
function assertRefusedNewer(res) {
    assert.strictEqual(res.status, 422, JSON.stringify(res.body));
    assert.strictEqual(res.body.code, 'data_model_newer');
    assert.match(String(res.body.error), /newer version of Bee Flow/);
    assert.deepStrictEqual(writes(), []);
}

const newerTemplatePart = () => ({ definition: emptyDefinition('Later'), dataModel: { modelVersion: DATA_MODEL_VERSION + 1, tables: [] } });

test('import: an archive whose data model is newer: 422 data_model_newer, no app is created', async () => {
    await db.settle();
    const res = await api.call('POST', '/api/studio-apps/import', {
        body: { format: APP_FORMAT, schemaVersion: APP_SCHEMA_VERSION, app: { name: 'Later' }, template: newerTemplatePart() },
    });
    assertRefusedNewer(res);
});

test('import, wrapped as { envelope }: the same 422', async () => {
    await db.settle();
    const res = await api.call('POST', '/api/studio-apps/import', {
        body: { envelope: { format: APP_FORMAT, schemaVersion: APP_SCHEMA_VERSION, app: { name: 'Later' }, template: newerTemplatePart() } },
    });
    assertRefusedNewer(res);
});

test('template import: a template file whose data model is newer: 422 data_model_newer, no template is stored', async () => {
    await db.settle();
    const res = await api.call('POST', '/api/studio-apps/templates/import', {
        body: { format: TEMPLATE_FORMAT, schemaVersion: TEMPLATE_SCHEMA_VERSION, template: { title: 'Later', ...newerTemplatePart() } },
    });
    assertRefusedNewer(res);
});

test('import: a data model at the version this installation reads is not refused as newer', async () => {
    await db.settle();
    const res = await api.call('POST', '/api/studio-apps/templates/import', {
        body: { format: TEMPLATE_FORMAT, schemaVersion: TEMPLATE_SCHEMA_VERSION, template: { title: 'Now', definition: emptyDefinition('Now'), dataModel: { modelVersion: DATA_MODEL_VERSION, tables: [] } } },
    });
    assert.notStrictEqual(res.body?.code, 'data_model_newer', JSON.stringify(res.body));
});
