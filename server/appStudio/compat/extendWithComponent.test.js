'use strict';

/**
 * Extend a copy of every saved app with an internal React control. Exercise the
 * real placement tools and the save and publish validators without compiling a
 * bundle for every fixture. The HTTP + compiler path is in mcpStudio.project.pg.test.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { applyToolCall } = require('../builderTools');
const { canonCodeComponents } = require('../code/codeComponents.mts');
const { publicScreenIds } = require('../code/codeScreen.mts');
const { emptyDataModel } = require('../dataModel');
const { corpusNames, readCorpus } = require('./corpus.mts');
const { canonicalOf, publicSection, validationSection } = require('./expectations.mts');

const component = 'TeamCounter';

function draft(entry, before) {
    const declarations = canonCodeComponents({ [component]: { label: 'Team counter', visual: true } }, (_code, path, message) => {
        assert.fail(`${path}: ${message}`);
    });
    return {
        def: canonicalOf({ ...before, codeComponents: { ...before.codeComponents, ...declarations } }),
        dataModel: entry.dataModel || emptyDataModel(),
        datasetIds: (entry.datasets || []).map(d => d.id),
        rowCounts: {},
    };
}

async function signedInSection(wrap) {
    const { def } = wrap;
    const visitor = publicScreenIds(def);
    const pages = def.screens.filter(s => !visitor.has(s.id));
    const page = pages.find(s => s.id === def.homeScreenId) || pages[0];
    if (page) return { screenId: page.id, sectionId: page.sections[0].id, created: false };

    // A public-only app gets an internal page. Never change which pages a visitor can open.
    const result = await applyToolCall('app_add_screen', { name: 'Team' }, wrap);
    assert.ok(!result.error, result.error);
    return { screenId: result.screenId, sectionId: result.sectionId, created: true };
}

function checkValidation(entry, after) {
    const expected = validationSection(entry);
    for (const phase of Object.values(expected)) {
        phase.warnings = [...phase.warnings, 'code.not_built @ code'].sort();
    }
    assert.deepEqual(validationSection({ ...entry, definition: after }), expected);
}

function checkPublicPage(entry, before, after) {
    // The schema marker advances when the first custom component is added.
    const prior = { ...before, schemaVersion: after.schemaVersion };
    assert.deepEqual(publicSection({ ...entry, definition: after }), publicSection({ ...entry, definition: prior }));
}

function checkOriginal(before, after, target) {
    const copy = structuredClone(after);
    const page = copy.screens.find(s => s.id === target.screenId);
    const added = page.sections.find(s => s.id === target.sectionId).children.pop();
    assert.equal(added.type, 'code_component');
    assert.equal(added.props.component, component);
    if (target.created) assert.equal(copy.screens.pop().id, target.screenId);
    delete copy.codeComponents[component];
    if (!before.codeComponents) {
        assert.deepEqual(copy.codeComponents, {});
        delete copy.codeComponents;
    }
    copy.schemaVersion = before.schemaVersion;
    assert.deepEqual(copy, before);
}

for (const name of corpusNames()) {
    test(`${name}: an internal React control preserves the existing app and its public surface`, async () => {
        const entry = readCorpus(name);
        const before = canonicalOf(entry.definition);
        const wrap = draft(entry, before);
        const target = await signedInSection(wrap);
        const placed = await applyToolCall('app_add_components', {
            parentId: target.sectionId, components: [{ type: 'code_component', props: { component } }],
        }, wrap);
        assert.ok(!placed.error, placed.error);
        const after = canonicalOf(wrap.def);
        assert.ok(!publicScreenIds(after).has(target.screenId));
        assert.deepEqual(canonicalOf(after), after);
        checkValidation(entry, after);
        checkPublicPage(entry, before, after);
        checkOriginal(before, after, target);
    });
}
