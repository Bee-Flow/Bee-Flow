// @typecheck
/**
 * The name a stored file downloads under (./downloadName.mts): the person's file name, never the
 * stamp the storage key carries in front of it.
 *
 * Run: cd server && node --test core/http/downloadName.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { plainStoredName, chosenDownloadName } = require('./downloadName.mts');

test('the timestamp and random stamp of a stored copy are dropped', () => {
    assert.strictEqual(plainStoredName('1796247207565_7e2d97_Brief-netjes.docx'), 'Brief-netjes.docx');
    assert.strictEqual(plainStoredName('upload_1796247171294_1430ff16_Geschiedenis-van-AI.pptx'), 'Geschiedenis-van-AI.pptx');
    assert.strictEqual(plainStoredName('9f8e7d6c5b4a3210--logo.png'), 'logo.png');
});

test('an underscore inside the real name stays', () => {
    assert.strictEqual(plainStoredName('1796247207565_7e2d97_Q3_report_final.xlsx'), 'Q3_report_final.xlsx');
});

test('a name without a stamp is left alone', () => {
    assert.strictEqual(plainStoredName('Brief-netjes.docx'), 'Brief-netjes.docx');
    assert.strictEqual(plainStoredName('2026_budget.xlsx'), '2026_budget.xlsx');
    assert.strictEqual(plainStoredName('v2_report.xlsx'), 'v2_report.xlsx');
    assert.strictEqual(plainStoredName('1796247207565_7e2d97_'), '1796247207565_7e2d97_');
});

test('a name asked for wins, cleaned of path and control characters', () => {
    assert.strictEqual(chosenDownloadName('Brief-netjes (versie 2).docx', '1796247207565_7e2d97_Brief-netjes.docx'), 'Brief-netjes (versie 2).docx');
    assert.strictEqual(chosenDownloadName('../../etc/passwd\n', 'x.docx'), '.. .. etc passwd');
    assert.strictEqual(chosenDownloadName('', '1796247207565_7e2d97_Brief-netjes.docx'), 'Brief-netjes.docx');
    assert.strictEqual(chosenDownloadName(['a', 'b'], '1796247207565_7e2d97_x.docx'), 'x.docx');
    assert.strictEqual(chosenDownloadName(undefined, ''), 'download');
});
