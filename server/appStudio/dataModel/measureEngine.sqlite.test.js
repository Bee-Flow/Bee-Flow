'use strict';

/**
 * Measures and the calendar on an app whose data is on the SQLite engine: reads were refused, but
 * a save was not, and a calendar save queued a build that runs Postgres statements on SQLite and
 * failed. Now every way in refuses a measure or a calendar that is added or changed, with the
 * engine gate's own sentence (engine_pg_required): the builder's tools (a refusal it can say) and
 * a model save as the schema route makes it. A model without measures still saves, and an app on
 * SQLite can still drop a calendar it has.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/dataModel/measureEngine.sqlite.test.js
 */

const os = require('node:os');
const path = require('node:path');

process.env.STUDIO_APP_ENGINE = 'sqlite';
process.env.STUDIO_APP_DB_WORK_DIR = path.join(os.tmpdir(), `beeflow-measure-engine-test-${process.pid}`);

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { close } = usePglitePool();
const OWNER = 'u-measure-sqlite';

let ctx;
before(async () => {
    await require('../../stores/userStore').initDB();
    const apps = require('../../stores/studioAppStore');
    const data = require('../../stores/studioAppDataStore');
    await apps.initDB();
    await data.initDB();
    ctx = { apps, data, builder: require('../builderTools'), loadDraft: require('../mcpBuilder').loadDraft };
}, { timeout: 120_000 });
after(close);

const ORDERS = { key: 'orders', name: 'Orders', fields: [{ key: 'amount', name: 'Amount', type: 'number' }, { key: 'ordered_on', name: 'Ordered on', type: 'date' }] };
const SERVER_SENTENCE = /this server keeps app data in SQLite\. Ask the administrator to switch the server to Postgres\./;

async function sqliteApp() {
    const { emptyDefinition } = require('../componentSpecs');
    const app = await ctx.apps.createStudioApp({ userId: OWNER, organizationId: 'org-sqlite', name: 'Numbers', definition: emptyDefinition('Numbers') });
    const draft = (await ctx.loadDraft(app.id, OWNER)).draftWrap;
    const table = await ctx.builder.applyToolCall('app_upsert_table', ORDERS, draft);
    assert.ok(!table.error, JSON.stringify(table));
    return { app, draft };
}

test('the builder is refused a measure and a calendar with the sentence it can say; nothing is saved', async () => {
    const { app, draft } = await sqliteApp();
    const measure = await ctx.builder.applyToolCall('app_upsert_measure', { measure: { key: 'revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' } } }, draft);
    assert.equal(measure.code, 'engine_pg_required');
    assert.match(measure.error, SERVER_SENTENCE);
    const calendar = await ctx.builder.applyToolCall('app_set_calendar', { timeZone: 'Europe/Amsterdam' }, draft);
    assert.equal(calendar.code, 'engine_pg_required');
    const stored = (await ctx.data.getDataModel(app.id, OWNER)).model;
    assert.equal(stored.measures, undefined);
    assert.equal(stored.calendar, undefined);
});

test('a model save with a measure or a calendar is refused on every path; without them it saves', async () => {
    const { app } = await sqliteApp();
    const meta = await ctx.data.getDataModel(app.id, OWNER);
    const withMeasure = { ...meta.model, measures: [{ key: 'revenue', table: 'orders', agg: { fn: 'count' } }] };
    await assert.rejects(ctx.data.saveDataModel(app.id, OWNER, withMeasure, { expectedVersion: meta.modelVersion }), (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, 'engine_pg_required');
        assert.match(err.message, SERVER_SENTENCE);
        return true;
    });
    const withCalendar = { ...meta.model, calendar: { timeZone: 'UTC' } };
    await assert.rejects(ctx.data.saveDataModel(app.id, OWNER, withCalendar, { expectedVersion: meta.modelVersion }), /keeps app data in SQLite/);
    const plain = { ...meta.model, tables: meta.model.tables.map((t) => ({ ...t, name: 'Sales' })) };
    assert.ok((await ctx.data.saveDataModel(app.id, OWNER, plain, { expectedVersion: meta.modelVersion })).ok);
});

test('the decision: new or changed measures and calendars need Postgres, removing them never does', async () => {
    const { addsMeasureWork } = await import('./measureCalendarSave.mts');
    const m = { id: 'msr_aaaa01', key: 'a', table: 'orders', agg: { fn: 'count' } };
    assert.equal(addsMeasureWork({ tables: [] }, { measures: [m] }), true);
    assert.equal(addsMeasureWork({ measures: [m] }, { measures: [{ ...m, name: 'A' }] }), true);
    assert.equal(addsMeasureWork({ tables: [] }, { calendar: { timeZone: 'UTC' } }), true);
    assert.equal(addsMeasureWork({ measures: [m] }, { measures: [m] }), false);
    assert.equal(addsMeasureWork({ measures: [m], calendar: { timeZone: 'UTC' } }, { tables: [] }), false);
});
