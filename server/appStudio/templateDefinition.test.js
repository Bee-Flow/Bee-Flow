/**
 * The definition a template gives a new app: cloned, renamed, canonicalized, and in the zone of a
 * new app when the template names none (the create-from-template route and app_apply_template).
 *
 * Run: node --require ./testUtils/registerFeatures.js --test appStudio/templateDefinition.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { definitionFromTemplate } = require('./templateDefinition.mts');
const { getTemplate } = require('./templates');
const { validateAppDefinition } = require('./validate');
const { DEFAULT_APP_TIME_ZONE } = require('../stores/lib/appTimeZone.mts');

test('a template without a zone gives the app the organisation\'s zone, a valid definition, and is not mutated', () => {
    const template = getTemplate('app-request-form').definition;
    assert.strictEqual(template.format?.timeZone, undefined, 'a template without a zone');
    const before = JSON.stringify(template);
    const made = definitionFromTemplate(template, { name: 'Intake' });
    assert.strictEqual(made.refused, false);
    assert.strictEqual(made.def.format.timeZone, DEFAULT_APP_TIME_ZONE);
    assert.strictEqual(made.def.meta.name, 'Intake');
    assert.strictEqual(validateAppDefinition(made.def).ok, true);
    assert.strictEqual(JSON.stringify(template), before, 'the shared template is untouched');
});

test('the zone given wins over the default: the zone the draft already had', () => {
    const made = definitionFromTemplate(getTemplate('app-request-form').definition, { zone: 'America/New_York' });
    assert.strictEqual(made.def.format.timeZone, 'America/New_York');
});

test('a template that names its own format keeps it as it is', () => {
    const template = getTemplate('app-sales-dashboard').definition;
    const made = definitionFromTemplate(template, { zone: 'America/New_York' });
    assert.deepStrictEqual(made.def.format, template.format);
});

test('a template written by a newer install is refused, with the copy to report', () => {
    const made = definitionFromTemplate({ schemaVersion: 999, meta: { name: 'Later' } }, { name: 'Mine' });
    assert.strictEqual(made.refused, true);
    assert.strictEqual(made.copy.meta.name, 'Mine');
});
