'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NMBRS_TOOLS } = require('../integrations/nmbrsTools');
const { getOutputSchema, iterableFieldsOf, synthesizeDryRunOutput } = require('./outputSchemas');
const { applyInspectTool } = require('./builderTools/inspection');
const { supportsPagination } = require('../core/automationModel/integrationPaging.mts');
const { isSideEffect } = require('./sideEffectMap');

test('every Nmbrs read is inspectable before its first run, with paging available only on page envelopes', async t => {
    t.mock.method(require('./shapeCache'), 'getShape', async () => null);
    const schemas = Object.fromEntries(NMBRS_TOOLS.map(({ function: fn }) => [fn.name, fn.parameters]));
    const wrap = { userId: 'owner', _availableToolNames: new Set(Object.keys(schemas)), _inputSchemasByTool: schemas };
    for (const [tool, input] of Object.entries(schemas)) {
        const { shape, sample, outputSchema } = getOutputSchema(tool);
        assert.equal(outputSchema.type, 'object');
        assert.deepEqual(Object.keys(outputSchema.properties), Object.keys(shape));
        for (const [field, value] of Object.entries(sample)) {
            const type = Array.isArray(value) ? 'array' : value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value;
            assert.ok([outputSchema.properties[field].type].flat().includes(type), tool + '.' + field);
        }
        assert.equal(isSideEffect(tool), false, tool);
        const info = await applyInspectTool({ tool }, wrap);
        assert.equal(info.source, 'curated', tool);
        assert.deepEqual(info.requiredInputs, input.required || [], tool);
        assert.ok(info.shape && info.sample, tool);
        for (const key of Object.keys(sample)) assert.ok(key in shape, tool + '.' + key);
        assert.deepEqual(synthesizeDryRunOutput(tool, {}), sample, tool);
        if (sample.items) assert.deepEqual(iterableFieldsOf(tool), ['items']);
        const paged = !!(input.properties?.limit && input.properties?.offset);
        assert.equal('hasMore' in sample, paged, tool);
        assert.equal(supportsPagination(tool), paged, tool);
        assert.equal(!!info.pagination, paged, tool);
        if (paged) {
            assert.equal(sample.nextOffset, null);
            assert.equal(sample.count, sample.items.length);
            assert.equal(sample.total, sample.count);
        }
    }
});
