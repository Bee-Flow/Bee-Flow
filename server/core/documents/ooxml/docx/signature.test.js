'use strict';
/**
 * core/documents/ooxml/docx/signature.mts: a signed Word or PowerPoint file is only edited with
 * the signature_removed acknowledgement, and then the edited copy leaves the signature parts
 * out (with their relationship and content type); everything else is as for any edit.
 *
 * Run: cd server && node --test core/documents/ooxml/docx/signature.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { applyDocxEdit } = require('./edit.mts');
const { applyPptxEdit } = require('../pptx/edit.mts');
const { SIGNED_REFUSAL, SIGNATURE_REMOVED } = require('./signature.mts');
const F = require('../../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, assertPackageConsistent } = require('../../../../testUtils/ooxmlPackageDiff');

const SIGNATURE_PARTS = ['_xmlsignatures/origin.sigs', '_xmlsignatures/sig1.xml', '_xmlsignatures/_rels/origin.sigs.rels'];

for (const [name, build, apply, op, part] of [
    ['Word', F.docxLibraryDocx, applyDocxEdit, { op: 'replace_text', find: 'Header', replace: 'Top' }, 'word/header1.xml'],
    ['PowerPoint', F.pptxgenjsPptx, applyPptxEdit, { op: 'replace_text', find: 'Quarterly', replace: 'Yearly' }, 'ppt/slides/slide1.xml'],
]) {
    test(`${name}: a signed file needs signature_removed; the edited copy has no signature`, async () => {
        const signed = await F.withSignature(await build());
        const refused = apply(await openPackage(signed), { operations: [op] });
        assert.deepEqual(refused.result, { ok: false, errors: [{ message: SIGNED_REFUSAL }] });
        const pkg = await openPackage(signed);
        const done = apply(pkg, { operations: [op], acknowledge: ['signature_removed'] });
        assert.deepEqual(done.result.warnings, [SIGNATURE_REMOVED]);
        const out = await pkg.toBuffer();
        assertPackageDiff(signed, out, { touched: [part, '_rels/.rels', '[Content_Types].xml'], removed: SIGNATURE_PARTS });
        await assertPackageConsistent(out, signed);
        const none = apply(await openPackage(signed), { operations: [{ op: 'replace_text', find: 'Zebra', replace: 'x' }], acknowledge: ['signature_removed'] });
        assert.equal(none.changed, false, 'an edit that changes nothing keeps the signed file as it is');
    });
}
