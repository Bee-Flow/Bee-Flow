'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { emptyDefinition } = require('../../componentSpecs');
const { applySetMeta } = require('./metaTheme');

test('app_set_meta patches the app format and refuses an invalid setting without changing the draft', () => {
    const wrap = { def: emptyDefinition() };
    const out = applySetMeta(wrap, { format: { language: 'nl-NL', currency: 'EUR', currencyDecimals: 2 } });
    assert.deepEqual(out.format, { language: 'nl-NL', currency: 'EUR', currencyDecimals: 2 });
    assert.equal(wrap.def.schemaVersion, 3);
    const patch = applySetMeta(wrap, { format: { currencyDecimals: 0 } });
    assert.deepEqual(patch.format, { language: 'nl-NL', currency: 'EUR', currencyDecimals: 0 });
    const before = wrap.def;
    assert.match((applySetMeta(wrap, { format: { currencyDecimals: 100 } })).error, /currencyDecimals/);
    assert.equal(wrap.def, before);
});
