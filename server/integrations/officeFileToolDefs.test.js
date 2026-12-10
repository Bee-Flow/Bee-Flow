/**
 * integrations/officeFileToolDefs.mts: the office tool definitions per format present. Every list
 * the model picks from (views, fields) holds each value once; a shared argument (refs, fields) says
 * what it means for every format in the chat; the size of the definitions stays within a budget
 * (characters of the JSON the model reads).
 *
 * Run: cd server && node --test integrations/officeFileToolDefs.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { officeToolDefinitions } = require('./officeFileToolDefs.mts');

const SETS = { docx: ['docx'], xlsx: ['xlsx'], pptx: ['pptx'], pdf: ['pdf'], all: ['docx', 'xlsx', 'pptx', 'pdf'] };
/** Characters of both definitions together; measured 2026-12 and given a little room (Excel's add_chart added about 250). */
const BUDGET = { docx: 6200, xlsx: 5850, pptx: 6200, pdf: 3500, all: 11500 };

const inspectOf = (formats) => officeToolDefinitions(formats).find((d) => d.function.name === 'office_inspect').function.parameters.properties;
const unique = (list) => list.length === new Set(list).size;

for (const [name, formats] of Object.entries(SETS)) {
    test(`${name}: every view and field once, and the definitions within ${BUDGET[name]} characters`, () => {
        const props = inspectOf(formats);
        assert.ok(unique(props.view.enum), JSON.stringify(props.view.enum));
        if (props.fields) assert.ok(unique(props.fields.items.enum), JSON.stringify(props.fields.items.enum));
        const size = officeToolDefinitions(formats).reduce((n, d) => n + JSON.stringify(d).length, 0);
        assert.ok(size <= BUDGET[name], `${name}: ${size} characters`);
    });
}

test('with every format: refs and fields say what they mean for PowerPoint, Excel and Word', () => {
    const props = inspectOf(SETS.all);
    for (const word of ['PowerPoint', 'Excel', 'Word']) {
        assert.ok(props.refs.description.includes(word), `refs: ${word}`);
        assert.ok(props.fields.description.includes(word), `fields: ${word}`);
    }
    assert.deepEqual(props.view.enum, ['overview', 'outline', 'styles', 'cells', 'totals', 'compare', 'slides', 'layout', 'metadata']);
});

test('a chat with only a picture: the picture operations, no Office or PDF guidance, within 3800 characters', () => {
    const defs = officeToolDefinitions([], true);
    const edit = defs.find((d) => d.function.name === 'office_edit').function.description;
    for (const op of ['crop', 'grayscale', 'black_and_white', 'rotate', 'flip', 'resize', 'adjust', 'replace_color']) assert.ok(edit.includes(op), op);
    assert.ok(!edit.includes('PowerPoint') && !edit.includes('PDF:'), edit);
    assert.deepEqual(defs[0].function.parameters.properties.view.enum, ['overview', 'metadata']);
    const size = defs.reduce((n, d) => n + JSON.stringify(d).length, 0);
    assert.ok(size <= 3800, `${size} characters`);
    assert.ok(!officeToolDefinitions(['pdf']).some((d) => d.function.description.includes('grayscale')), 'no picture operations without a picture');
});
