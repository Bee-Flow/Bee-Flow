/**
 * A new app (a blank one, or one the builder makes) gets the organisation's zone
 * in `format.timeZone`, so its data is computed in a local day from the start. An
 * app that names its own zone keeps it.
 *
 * Run: node --test appStudio/defaultAppFormat.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';
require('../testUtils/routeHarness').recordDb();

const { withDefaultAppFormat } = require('./defaultAppFormat');
const { emptyDefinition } = require('./componentSpecs');
const { DEFAULT_APP_TIME_ZONE } = require('../stores/lib/appTimeZone.mts');

test('a blank new app gets the zone of the organisation', async () => {
    const def = await withDefaultAppFormat(emptyDefinition('Orders'));
    assert.strictEqual(def.format.timeZone, DEFAULT_APP_TIME_ZONE);
    assert.ok(def.schemaVersion >= 3, 'the format key needs schema 3');
});

test('a blank new app moves to the lowest version its words need, not to the newest this install reads', async () => {
    const { requiredSchemaVersion } = require('./schemaSince.mts');
    const def = await withDefaultAppFormat(emptyDefinition('Orders'));
    assert.strictEqual(def.schemaVersion, requiredSchemaVersion(def));
    assert.strictEqual(def.schemaVersion, 3, 'format is a version-3 word');
});

test('a new app with a format but no zone gets the zone and keeps the rest', async () => {
    const def = await withDefaultAppFormat({ ...emptyDefinition('Orders'), schemaVersion: 3, format: { currency: 'USD' } });
    assert.deepStrictEqual(def.format, { currency: 'USD', timeZone: DEFAULT_APP_TIME_ZONE });
    assert.strictEqual(def.schemaVersion, 3);
});

test('a new app that names its own zone keeps it', async () => {
    const input = { ...emptyDefinition('Orders'), schemaVersion: 3, format: { timeZone: 'America/New_York' } };
    assert.strictEqual(await withDefaultAppFormat(input), input);
});
