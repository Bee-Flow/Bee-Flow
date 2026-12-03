/**
 * core/documents/wordTemplateFill.mts: a Word template's tags as form fields, and the filled file, which is a real
 * .docx (a zip with word/document.xml) with the field, the loop and the condition rendered.
 *
 * Run: cd server && node --test core/documents/wordTemplateFill.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { wordTemplateFields, fillWordFile, filledFileName } = require('./wordTemplateFill.mts');

const para = (text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

/** A minimal .docx whose body is `paragraphs`, one <w:p> each. */
async function docx(paragraphs) {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        + paragraphs.map(para).join('') + '</w:body></w:document>');
    return zip.generateAsync({ type: 'nodebuffer' });
}

const FIXTURE = [
    'Beste {{klant: de naam van de klant}},',
    '{{#regels}}',
    '{{omschrijving}}: {{bedrag}}',
    '{{/regels}}',
    '{{#korting}}',
    'Je krijgt 10% korting.',
    '{{/korting}}',
    '{{^korting}}',
    'Geen korting dit keer.',
    '{{/korting}}',
    'Groet, {{afzender}}',
];

test('the tags become a text field, a list with its columns and one yes/no choice, in document order', () => {
    // As extractParameters stores them: document order, each name once.
    const parameters = [
        { name: 'klant', description: 'de naam van de klant' }, '#regels', 'omschrijving', 'bedrag', '/regels', '#korting', '/korting', '^korting', 'afzender',
    ];
    assert.deepEqual(wordTemplateFields(parameters), [
        { kind: 'text', key: 'klant', help: 'de naam van de klant' },
        { kind: 'list', key: 'regels', help: '', columns: [{ key: 'omschrijving', help: '' }, { key: 'bedrag', help: '' }] },
        { kind: 'yesno', key: 'korting', help: '' },
        { kind: 'text', key: 'afzender', help: '' },
    ]);
});

test('no parameters, odd entries and an unclosed section still give a form', () => {
    assert.deepEqual(wordTemplateFields(undefined), []);
    assert.deepEqual(wordTemplateFields(['', { name: 7 }, 'naam', 'naam']), [{ kind: 'text', key: 'naam', help: '' }]);
    assert.deepEqual(wordTemplateFields(['#items', 'titel']), [{ kind: 'list', key: 'items', help: '', columns: [{ key: 'titel', help: '' }] }]);
});

test('the filled file is a real .docx with the field, the loop and the condition rendered, and its styling kept', async () => {
    const filled = fillWordFile(await docx(FIXTURE), {
        klant: 'Bakker & Zn',
        regels: [{ omschrijving: 'Advies', bedrag: '€ 120' }, { omschrijving: 'Aangifte', bedrag: '€ 80' }],
        korting: true,
        afzender: 'Het kantoor',
    });
    const zip = await JSZip.loadAsync(filled);
    const xml = await zip.file('word/document.xml').async('string');
    const text = xml.replace(/<[^>]+>/g, '');
    assert.match(text, /Beste Bakker &amp; Zn,/);
    assert.match(text, /Advies: € 120/);
    assert.match(text, /Aangifte: € 80/);
    assert.match(text, /Je krijgt 10% korting\./);
    assert.doesNotMatch(text, /Geen korting/);
    assert.match(text, /Groet, Het kantoor/);
    assert.doesNotMatch(xml, /\{\{|\}\}/, 'no tag is left in the file');
    assert.match(xml, /xml:space="preserve"/, 'the runs are the template\'s own');
});

test('the other side of the condition, and a field nobody filled in prints nothing', async () => {
    const zip = await JSZip.loadAsync(fillWordFile(await docx(FIXTURE), { regels: [], korting: false }));
    const text = (await zip.file('word/document.xml').async('string')).replace(/<[^>]+>/g, '');
    assert.match(text, /Geen korting dit keer\./);
    assert.doesNotMatch(text, /undefined/);
    assert.match(text, /Beste ,/);
});

test('a tag the template never closes is a 422 that says so', async () => {
    let caught;
    try { fillWordFile(await docx(['{{#regels}} zonder einde']), {}); } catch (e) { caught = e; }
    assert.equal(caught?.status, 422);
    assert.equal(caught?.code, 'template_invalid');
});

test('the filled file is named after the template', () => {
    assert.equal(filledFileName({ fileName: 'Offerte.docx' }), 'Offerte_filled.docx');
    assert.equal(filledFileName({ fileName: 'Brief.DOCX' }), 'Brief_filled.docx');
});
