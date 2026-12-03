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
/** Characters of both definitions together; measured 2026-12 and given a little room. */
const BUDGET = { docx: 6200, xlsx: 5600, pptx: 6200, pdf: 3500, all: 11200 };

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
    assert.deepEqual(props.view.enum, ['overview', 'outline', 'styles', 'cells', 'compare', 'slides', 'layout', 'metadata']);
});
