'use strict';
/**
 * The words of each schema version, frozen. A schema version belongs to a release: once a release
 * reads version N, the words of N never change, so a new word can never take a number an older
 * install already reads (it would read the word's definitions and drop what it does not know).
 *
 * The words are every entry of the since index (schemaSince.mts) with its version: component
 * types, props, enum values, keys, binding kinds, step kinds, ... Version 3 is released and pinned
 * by its count and the sha256 of its sorted list. Version 4 is the version of the release this list
 * is being built for: its words are listed in full, and a word that joins version 4 is added here
 * in the same change. When version 4 ships, its list is pinned the same way as version 3, and a
 * new word takes version 5.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/schemaWords.freeze.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const since = require('./schemaSince.mts');
const { SCHEMA_VERSION_CURRENT } = require('./componentSpecs');

/** version -> sorted list of `family.name...` words, from the live catalogue. */
function wordsByVersion() {
    const out = new Map();
    const walk = (value, path) => {
        if (typeof value === 'number') {
            if (!out.has(value)) out.set(value, []);
            out.get(value).push(path.join('.'));
            return;
        }
        if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, [...path, k]);
    };
    walk(since.buildSinceIndex(since.liveCatalogue()), []);
    for (const list of out.values()) list.sort();
    return out;
}

const sha256 = (list) => crypto.createHash('sha256').update(list.join('\n')).digest('hex');

/** Released versions: count and hash of the sorted word list. Never edited once shipped. */
const RELEASED = Object.freeze({
    3: { count: 239, sha256: 'aba3e88e488516f424c7692b1a081a9bf0c8df469768cc99f7c0f8b252b9c3de' },
});

/** The version being built: every word, in full. A new definition word of this release is added here. */
const VERSION_4 = Object.freeze([
    'actionFields.sequence.resultShape',
    'bindingKinds.measures',
    'componentTypes.code_component',
    'props.code_component.component',
    'props.code_component.enabled',
    'props.code_component.events',
    'props.code_component.queries',
    'props.code_component.targets',
    'props.code_component.values',
    'props.code_component.vars',
    'topLevelKeys.code',
    'topLevelKeys.codeComponents',
]);

test('the newest version this server reads is the one being built', () => {
    assert.equal(SCHEMA_VERSION_CURRENT, 4);
});

test('a released version keeps its words', () => {
    const words = wordsByVersion();
    for (const [version, pin] of Object.entries(RELEASED)) {
        const list = words.get(Number(version)) || [];
        assert.equal(list.length, pin.count, `version ${version} has ${list.length} words; it shipped with ${pin.count}. A new word takes version ${SCHEMA_VERSION_CURRENT}.`);
        assert.equal(sha256(list), pin.sha256, `the words of version ${version} changed; a released version is frozen`);
    }
});

test('the words of version 4 are exactly the listed ones', () => {
    assert.deepEqual(wordsByVersion().get(4) || [], [...VERSION_4].sort());
});

test('no word claims a version this server does not read', () => {
    for (const version of wordsByVersion().keys()) {
        assert.ok(version >= 3 && version <= SCHEMA_VERSION_CURRENT, `a word has since ${version}; this server reads up to ${SCHEMA_VERSION_CURRENT}`);
    }
});
