const { test } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { readWorkflows, InputError, MAX_FLOWS } = require('./read.mts');

const definition = { triggers: { manual: { type: 'Request' } }, actions: { invoke: { type: 'Http' } } };
const asBuffer = doc => Buffer.from(JSON.stringify(doc));

async function archive(files) {
    const zip = new JSZip();
    for (const [file, contents] of Object.entries(files)) zip.file(file, contents);
    return zip.generateAsync({ type: 'nodebuffer' });
}

test('reads only definitions from solution and non-solution packages', async () => {
    const buffer = await archive({
        'Workflows/one.json': asBuffer({ properties: { definition } }),
        'Microsoft.Flow/flows/flow-id/definition.json': asBuffer({ definition }),
        'Microsoft.Flow/flows/flow-id/connections.json': 'unreadable private metadata',
        'other.json': 'unreadable private metadata',
    });
    assert.deepEqual(await readWorkflows(buffer), { kind: 'power_automate', flows: [definition, definition] });
});

test('rejects invalid archives, paths, files and oversized batches without quoting source material in the error', async () => {
    const inputs = [
        Buffer.from('not JSON'), Buffer.from('PK-unknown'),
        asBuffer(Array(MAX_FLOWS + 1).fill(definition)),
        await archive({ 'Workflows/../../private.json': asBuffer(definition) }),
        await archive({ 'Workflows/private.json': 'private material' }),
        await archive({ 'private.json': asBuffer(definition) }),
    ];
    for (const input of inputs) {
        await assert.rejects(readWorkflows(input), e => e instanceof InputError && !e.message.includes('private'));
    }
});
