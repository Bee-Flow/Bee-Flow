'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { applyNl } = require('./update-nl-privacy-compliance-2026-12');
const wording = require('./data/privacy-compliance-2026-12-nl.json');
const english = {
    ...require('../i18n/defaults/en/pii'),
    ...require('../i18n/defaults/en/chat_monitoring'),
    ...require('../i18n/defaults/en/compliance'),
    ...require('../i18n/defaults/en/member_settings'),
    ...require('../i18n/defaults/en/vault'),
    ...require('../i18n/defaults/en/knowledge'),
    ...require('../i18n/defaults/en/permissions'),
};

test('only shipped wording is updated, local changes survive and the update is idempotent', () => {
    const fresh = applyNl({});
    for (const [key, { was, now }] of Object.entries(wording)) {
        assert.equal(fresh[key], now);
        for (const previous of was) assert.equal(applyNl({ [key]: previous })[key], now, key);
        for (const local of ['', 'Our wording']) assert.equal(applyNl({ [key]: local })[key], local, key);
        assert.doesNotMatch(now, /Privacy Shield/iu);
        assert.doesNotMatch(english[key], /Privacy Shield/iu);
    }
    assert.deepEqual(applyNl({ ...fresh }), fresh);
});

test('the legal notice and check descriptions preserve every substitution', () => {
    const fields = value => (value.match(/\{[\w]+\}/g) || []).sort();
    for (const [key, { now }] of Object.entries(wording)) {
        assert.deepEqual(fields(now), fields(english[key]), key);
    }
});
