'use strict';

/**
 * The words of a screen as a report (filter bar of a screen, interactions, drill) are words of
 * schema version 5: a definition that uses one is stored as version 5, which an install that reads
 * up to version 4 refuses as a newer definition (422), and a definition without them keeps its
 * version.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { canonicalizeAppDefinition } = require('./canonicalize');
const { validateAppDefinition } = require('./validate');
const since = require('./schemaSince.mts');
const { emptyDefinition } = require('./componentSpecs');

/** A one-screen app with these nodes in its first section. */
function appWith(...nodes) {
    const def = emptyDefinition('Report');
    nodes.forEach((n, i) => def.screens[0].sections[0].children.push({ id: `cmp_rpt0000${i + 1}`, visible: true, style: { span: 6 }, ...n }));
    return canonicalizeAppDefinition(def).def;
}

const revenue = { kind: 'measures', measures: ['revenue'] };

test('a filter bar of the screen, interactions and drill need version 5', () => {
    const bar = appWith({ type: 'filter_bar', props: { target: 'screen', fields: [{ name: 'region', type: 'dimension', path: 'customer.region', measure: 'revenue' }] } });
    assert.equal(bar.schemaVersion, 5);
    assert.equal(bar.screens[0].sections[0].children[0].props.target, 'screen');
    assert.equal(appWith({ type: 'chart', props: { source: revenue, interactions: [{ target: 'cmp_rpt00002', mode: 'none' }] } }).schemaVersion, 5);
    assert.equal(appWith({ type: 'chart', props: { source: revenue, drill: [{ date: 'ordered_on', level: 'year' }, { date: 'ordered_on', level: 'month' }] } }).schemaVersion, 5);
    assert.equal(appWith({ type: 'chart', props: { source: revenue, drillTarget: 's_other0001' } }).schemaVersion, 5);
    assert.equal(appWith({ type: 'stat', props: { value: revenue, drillTarget: 's_other0001' } }).schemaVersion, 5);
    assert.equal(appWith({ type: 'code_component', props: { component: 'Teller', followFilters: true } }).schemaVersion, 5, 'a code component that follows the filters of the screen');
    assert.equal(appWith({ type: 'filter_bar', props: { fields: [{ name: 'when', type: 'relativeDate', path: 'ordered_on' }] } }).schemaVersion, 5, 'a new kind of filter is a new word even on a bar that writes variables');
});

test('what a report does not use keeps its version; an install that reads version 4 refuses a report', () => {
    const plain = appWith({ type: 'filter_bar', props: { fields: [{ name: 'q', type: 'search' }, { name: 'day', type: 'date' }] } }, { type: 'chart', props: { source: revenue } });
    assert.ok(plain.schemaVersion < 5, `an app without the new words stays on its version (${plain.schemaVersion})`);
    const report = appWith({ type: 'filter_bar', props: { target: 'screen', fields: [{ name: 'r', type: 'dimension', path: 'status', measure: 'revenue' }] } });
    assert.equal(since.requiredSchemaVersion(report), 5);
    // An install that reads up to version 4 refuses a stored version 5 (schema_newer, 422); the version is what carries it.
    assert.equal(report.schemaVersion, 5);
});

test('the words are checked: a drill level and an interaction mode come from a closed list', () => {
    const report = appWith({ type: 'chart', props: { source: revenue, drill: [{ date: 'ordered_on', level: 'year' }] } });
    assert.equal(validateAppDefinition(report).ok, true);
    const odd = JSON.parse(JSON.stringify(report));
    const props = odd.screens[0].sections[0].children[0].props;
    props.drill = [{ date: 'ordered_on', level: 'fortnight' }];
    props.interactions = [{ target: 'cmp_other0001', mode: 'highlight' }];
    const paths = validateAppDefinition(odd).errors.map((e) => e.path);
    assert.ok(paths.some((p) => p.endsWith('drill[0].level')), 'a level outside the list is an error');
    assert.ok(paths.some((p) => p.endsWith('interactions[0].mode')), 'so is a mode');
});
