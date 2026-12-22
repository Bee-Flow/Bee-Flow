'use strict';
/**
 * The words of each schema version, frozen. A schema version belongs to a release: once a release
 * reads version N, the words of N never change, so a new word can never take a number an older
 * install already reads (it would read the word's definitions and drop what it does not know).
 *
 * The words are every entry of the since index (schemaSince.mts) with its version: component
 * types, props, enum values, keys, binding kinds and step kinds. Versions 3 through 9
 * have shipped. The release v2026.12.21 reads version 9. New words belong to version 10.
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
    4: { count: 12, sha256: '857748c78c83978b4faf5ab2789de6747879df4c09f8988aa7845992a4038b1e' },
    5: { count: 32, sha256: 'ca98af5e1e7a4099fcf3dd51ff3e5aa97737f107af6164a42706a4c74531978a' },
    6: { count: 9, sha256: '2ce5f5913105c8012f95854233d92c04f1ccfb5244e57f72552472fca9b6d68e' },
    9: { count: 12, sha256: '523b87a4424e61207852a398b767714bb9801addb22bf7056287742bd3f67274' },
});

/** Released definitions retain all version 7 words. */
const VERSION_7 = Object.freeze([
    'actionFields.ai_extract.photoDetails',
    'actionFields.ai_extract.publicWebQueries',
    'actionFields.ai_extract.sourceReport',
    'actionFields.ai_generate.photoDetails',
    'actionFields.ai_generate.publicWebQueries',
    'actionFields.ai_generate.sourceBatches',
    'actionFields.ai_generate.sourceReport',
    'actionFields.sequence.recoverable',
    'componentTypes.file_batch_queue',
    'componentTypes.file_dropzone',
    'componentTypes.pdf_redaction_editor',
    'stepFields.ai_extract.photoDetails',
    'stepFields.ai_extract.publicWebQueries',
    'stepFields.ai_extract.sourceReport',
    'stepFields.ai_generate.photoDetails',
    'stepFields.ai_generate.publicWebQueries',
    'stepFields.ai_generate.sourceBatches',
    'stepFields.ai_generate.sourceReport',
    'stepKinds.batch_process',
    'stepKinds.download_files',
    'stepKinds.pdf_detect_regions',
    'stepKinds.pdf_ocr',
    'stepKinds.pdf_redact_regions',
    'stepKinds.zip_files',
]);

test('the newest version this server reads is the one being built', () => {
    assert.equal(SCHEMA_VERSION_CURRENT, 10);
});

test('a released version keeps its words', () => {
    const words = wordsByVersion();
    for (const [version, pin] of Object.entries(RELEASED)) {
        const list = words.get(Number(version)) || [];
        assert.equal(list.length, pin.count, `version ${version} has ${list.length} words; it shipped with ${pin.count}. A new word takes version ${SCHEMA_VERSION_CURRENT}.`);
        assert.equal(sha256(list), pin.sha256, `the words of version ${version} changed; a released version is frozen`);
    }
});

test('the words of version 7 are exactly the listed ones', () => {
    assert.deepEqual(wordsByVersion().get(7) || [], [...VERSION_7].sort());
});

test('the words of version 8 are exactly the listed ones', () => {
    assert.deepEqual(wordsByVersion().get(8) || [], [
        'actionFields.ai_extract.pdfRange',
        'actionFields.ai_generate.pdfPageSize',
        'actionFields.ai_generate.pdfRange',
        'stepFields.ai_extract.pdfRange',
        'stepFields.ai_generate.pdfPageSize',
        'stepFields.ai_generate.pdfRange',
        'stepFields.file_intake.messageOnly',
        'stepFields.file_intake.messageRecordId',
    ]);
});

test('no word claims a version this server does not read', () => {
    for (const version of wordsByVersion().keys()) {
        assert.ok(version >= 3 && version <= SCHEMA_VERSION_CURRENT, `a word has since ${version}; this server reads up to ${SCHEMA_VERSION_CURRENT}`);
    }
});
