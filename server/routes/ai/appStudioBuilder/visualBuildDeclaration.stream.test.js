'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, call, say, request, accepted, unchanged, read, first, retitle, toolResult,
} = require('../../../testUtils/visualBuilder');

function create(id, asFiles, label) {
    const text = `export default function Report(){return <h2>${label}</h2>}`;
    const change = asFiles ? { files: [{ path: './index.tsx', text }] } : { source: text };
    return call(id, 'app_code_component', { name: 'Report', ...change });
}

for (const asFiles of [true, false]) {
    test(`a new component can switch from ${asFiles ? 'files to source' : 'source to files'} to fix a build`, async () => {
        const events = await request(create('bad', asFiles, '{missingTitle}'), create('fixed', !asFiles, 'Orders'),
            call('place', 'app_code_screen', { name: 'Orders', component: 'Report' }), say('Ready.'));
        assert.ok(toolResult('bad').build.diagnostics.some(d => d.code === 'TS2304'));
        assert.equal(toolResult('fixed').build.status, 'ok');
        assert.equal(accepted(events, state().original).codeComponents.Report.entry, 'components/Report/index.tsx');
    });
}

function replaceEntry(id, label) {
    const { file } = state();
    return call(id, 'app_code_component', { name: 'Badge', files: [
        { path: './index.tsx', version: file.fileVersion, text: file.text.replace('Initial', label) },
    ] });
}

test('a successful no-op declaration cannot clear a broken entry submitted through files', async () => {
    const events = await request(replaceEntry('bad', '{missingTitle}'), retitle(),
        call('same', 'app_code_component', { name: 'Badge' }), say('Done.'), say('Stopped.'));
    assert.ok(toolResult('bad').build.diagnostics.some(d => d.code === 'TS2304'));
    assert.equal(toolResult('same').build.status, 'ok');
    await unchanged(events);
});

test('a targeted edit can fix a refused file replacement from a component declaration', async () => {
    const events = await request(replaceEntry('bad', '{missingTitle}'), first(), say('Updated.'));
    assert.ok(toolResult('bad').error);
    accepted(events, state().original);
    assert.match((await read()).text, /Interim/);
});

test('resubmitting the corrected entry in files also clears its refusal', async () => {
    const events = await request(replaceEntry('bad', '{missingTitle}'), replaceEntry('good', 'Orders'), say('Updated.'));
    assert.ok(toolResult('bad').error);
    accepted(events, state().original);
    assert.match((await read()).text, /Orders/);
});

test('a valid entry can correct a visual refusal after compilation succeeded', async () => {
    const { file, original } = state();
    const blank = call('blank', 'app_code_component', { name: 'Badge', files: [
        { path: './other.ts', text: 'export const headline = "Other";' },
        { path: './index.tsx', version: file.fileVersion, text: 'export default function Badge(){return null;}' },
    ] });
    const events = await request(blank, replaceEntry('fixed', 'Visible'), say('Updated.'));
    assert.equal(toolResult('blank').build.status, 'ok');
    assert.match(toolResult('blank').error, /editable JSX/);
    assert.equal(toolResult('blank').rejectedPath, file.path);
    accepted(events, original);
    assert.match((await read()).text, /Visible/);
});

test('a stale helper in a declaration is associated with that file even when the unchanged entry comes first', async () => {
    const { file, original, appId } = state();
    const batch = (id, version) => call(id, 'app_code_component', { name: 'Badge', files: [
        { path: './index.tsx', version: file.fileVersion, text: file.text },
        { path: './caption.ts', version, text: 'export const caption = "New";' },
    ] });
    const events = await request(batch('stale', 8), batch('fixed', 0), say('Updated.'));
    assert.match(toolResult('stale').error, /project changed/);
    assert.equal(toolResult('stale').rejectedPath, 'components/Badge/caption.ts');
    assert.equal(toolResult('fixed').build.status, 'ok');
    accepted(events, original);
    assert.deepEqual(await read(), file);
    const store = require('../../../appStudio/code/codeTree.mts').defaultCodeStore();
    assert.match((await store.readFile(appId, 'components/Badge/caption.ts')).text, /New/);
});

test('a smaller helper can correct a project size refusal without changing the existing entry', async t => {
    const { file, original } = state();
    const previous = process.env.STUDIO_APP_CODE_BYTES;
    t.after(() => {
        if (previous === undefined) delete process.env.STUDIO_APP_CODE_BYTES;
        else process.env.STUDIO_APP_CODE_BYTES = previous;
    });
    process.env.STUDIO_APP_CODE_BYTES = String(file.size + 100);
    const batch = (id, value) => call(id, 'app_code_component', { name: 'Badge', files: [
        { path: './index.tsx', version: file.fileVersion, text: file.text },
        { path: './caption.ts', text: `export const caption = "${value}";` },
    ] });
    const events = await request(batch('oversize', 'a'.repeat(200)), batch('small', 'New'), say('Updated.'));
    assert.match(toolResult('oversize').error, /byte budget/);
    assert.equal(toolResult('oversize').rejectedPath, 'components/Badge/caption.ts');
    accepted(events, original);
    assert.deepEqual(await read(), file);
});
