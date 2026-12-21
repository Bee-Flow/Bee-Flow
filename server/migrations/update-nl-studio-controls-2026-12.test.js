const assert = require('node:assert/strict');
const test = require('node:test');
const { rewordStudioControls } = require('./update-nl-studio-controls-2026-12');
const { translations } = require('../i18n/defaults/nl').loadNamespaceFiles();

test('Studio updates only previously shipped Dutch controls and can be upgraded twice', () => {
    const base = {
        'studio_libraries.vendors_title': 'Bibliotheken voor appcode',
        'studio_libraries.vendor_off': 'Deze organisatie geeft geen toegang',
        'studio_libraries.vendor_on': 'Aan: appcode mag haar importeren.',
        'admin_nav.modules_desc': 'Beheer onze eigen modules',
        'studio_tests.field_intent': 'Wat hij beschermt',
        'studio_tests.run': 'Eigen tekst',
        'unrelated': 'Behouden',
    };
    const next = rewordStudioControls(Object.freeze(base), translations);
    assert.deepEqual(next, {
        ...base,
        'studio_tests.field_intent': 'Doel van de test',
        'studio_libraries.vendors_title': 'Bibliotheken voor App Studio',
        'studio_libraries.vendor_on': 'Apps mogen deze versie importeren.',
    });
    assert.deepEqual(rewordStudioControls(next, translations), next);
    assert.deepEqual(rewordStudioControls(base, {}), base);
});
