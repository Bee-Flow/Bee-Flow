'use strict';

/**
 * A new, empty Word, Excel or PowerPoint file, made by the same builders as the chat's create_word_document,
 * create_spreadsheet and create_presentation: a real file of its kind (an OOXML package), nothing typed in it.
 *
 * Run: cd server && node --test usecases/files/blankOfficeFile.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { blankOfficeBytes } = require('./blankOfficeFile.mts');

const partsOf = async (bytes) => Object.keys((await JSZip.loadAsync(bytes)).files);

test('each kind is a real, empty file of its own format', async () => {
    const word = await blankOfficeBytes('word', { title: 'Naamloos document', sheetName: 'Blad1' });
    assert.ok((await partsOf(word)).includes('word/document.xml'));
    const text = await (await JSZip.loadAsync(word)).file('word/document.xml').async('string');
    assert.equal(text.replace(/<[^>]+>/g, '').replace(/​/g, '').trim(), '', 'nothing typed in it');
    const zip = await JSZip.loadAsync(word);
    const styles = await zip.file('word/styles.xml').async('string');
    for (const id of ['Title', 'ListBullet', 'ListNumber']) assert.ok(styles.includes(`w:styleId="${id}"`));
    const numbers = await zip.file('word/numbering.xml').async('string');
    assert.ok(numbers.includes('w:val="bullet"') && numbers.includes('w:val="decimal"'));
    const sheet = await blankOfficeBytes('excel', { title: 'Naamloos rekenblad', sheetName: 'Blad1' });
    assert.ok((await partsOf(sheet)).some((p) => p.startsWith('xl/worksheets/')));
    const workbook = await (await JSZip.loadAsync(sheet)).file('xl/workbook.xml').async('string');
    assert.match(workbook, /name="Blad1"/, 'its sheet in the person\'s language');
    const deck = await blankOfficeBytes('powerpoint', { title: 'Naamloze presentatie', sheetName: 'Blad1' });
    assert.deepEqual((await partsOf(deck)).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p)), ['ppt/slides/slide1.xml']);
});
