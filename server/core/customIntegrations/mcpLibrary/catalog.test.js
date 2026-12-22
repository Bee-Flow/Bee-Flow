'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { REMOTE_CATALOG, publicCatalog } = require('./catalog');
const english = require('../../../i18n/defaults/en/mcp_catalog');
const dutch = require('../../../i18n/defaults/nl/mcp_catalog.json');

test('each public service has matching standalone English and Dutch setup instructions', () => {
    const expected = {};
    for (const entry of REMOTE_CATALOG) {
        const prefix = 'mcp_catalog.' + entry.id + '.';
        expected[prefix + 'description'] = entry.description;
        if (entry.safetyNote) expected[prefix + 'safetyNote'] = entry.safetyNote;
        if (entry.auth.credential) {
            expected[prefix + 'label'] = entry.auth.credential.label;
            expected[prefix + 'help'] = entry.auth.credential.help;
        }
    }
    // The same dictionary also contains server-only local package descriptions.
    for (const [key, value] of Object.entries(expected)) assert.equal(english[key], value, key);
    assert.deepEqual([...Object.keys(dutch.translations), ...dutch.sameAsEnglish].sort(), Object.keys(english).sort());
});

test('public evidence for apps is specific to the endpoint and does not expose credential templates', () => {
    const entries = publicCatalog();
    const evidence = id => entries.find(entry => entry.id === id)?.appSupport;
    assert.equal(evidence('coingecko_apps').kind, 'linked');
    assert.equal(evidence('coingecko'), null);
    assert.equal(evidence('firecrawl').kind, 'resources');
    assert.equal(evidence('github').kind, 'documented');
    for (const entry of entries) {
        assert.ok(!('publicHeaders' in entry || 'auth' in entry));
        assert.equal(new URL(entry.docsUrl).protocol, 'https:', entry.id);
        if (entry.appSupport) assert.equal(new URL(entry.appSupport.source).protocol, 'https:', entry.id);
    }
});
