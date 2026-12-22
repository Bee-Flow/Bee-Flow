'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, edits, call, say, request, unchanged, accepted, event, seen, OWNER, toolResult, apps, read, first, retitle,
} = require('../../../testUtils/visualBuilder');

test('unsupported writes cannot replay a repair id against the accepted project', async () => {
    const { path, file } = state();
    const events = await request(call('bad', 'app_code_edit', edits('Initial', '{unknownVariable}')), send => {
        call('write', 'app_code_write', { path, version: file.fileVersion, text: file.text.replace('Initial', 'Unexpected'),
            repairId: toolResult('bad').repairId })(send);
    }, say('Done.'), say('Stopped.'));
    await unchanged(events);
    assert.ok(toolResult('write').error);
});

test('a table migration preview keeps the build error pending and changes no rows, model or definition', async () => {
    const data = require('../../../stores/studioAppDataStore');
    const { appId } = state();
    const before = await data.getDataModel(appId, OWNER.id);
    const preview = call('preview', 'app_upsert_table', { name: 'Preview table', fields: [{ key: 'title', type: 'text' }], dryRun: true });
    const events = await request(call('bad', 'app_code_edit', edits('Initial', '{missingLabel}')), preview, say('Done.'), say('Stopped.'));
    await unchanged(events);
    assert.ok(!toolResult('preview').error);
    assert.equal(toolResult('preview').dryRun, true);
    assert.equal(event(events, 'data_model').length, 0);
    assert.deepEqual(await data.getDataModel(appId, OWNER.id), before);
    assert.ok(seen.at(-1).text.includes('[STUDIO BUILD]'));
});

test('the assistant cannot extend a turn forever by returning more broken attempts', async () => {
    const broken = (i) => call('bad' + i, 'app_code_edit', edits('Initial', '{missingLabel' + i + '}'));
    const events = await request(broken(1), say('Done.'), broken(2), say('Done.'), broken(3), say('Done.'));
    await unchanged(events);
    const messages = JSON.parse(seen.at(-1).text);
    assert.equal(messages.filter(m => m.role === 'user' && m.content?.startsWith('[STUDIO BUILD]')).length, 2);
    assert.equal(seen.length, 6);
});

test('the repeat stop still ends the tool loop and retains only a safe diagnostic for a retry', async () => {
    const calls = Array.from({ length: 5 }, (_, i) => call('bad' + i, 'app_code_edit', edits('Initial', '{missingLabel}')));
    const events = await request(...calls);
    await unchanged(events);
    assert.ok(seen.length <= 4);
    const session = await apps.getBuilderSession(state().appId, OWNER.id);
    assert.equal(session.buildFailure?.code, 'TS2304');
    assert.equal(session.messages.at(-1).canCorrect, true);
    assert.ok(!JSON.stringify(session.buildFailure).includes('missingLabel'));
});

test('a schema-first declaration missing its entry can be corrected by creating that component with source', async () => {
    const events = await request(call('schema', 'app_code_component', { name: 'Report' }),
        call('create', 'app_code_component', { name: 'Report', source: 'export default function Report(){ return <h2>Sales</h2> }' }),
        call('place', 'app_code_screen', { name: 'Sales', component: 'Report' }), say('Ready.'));
    assert.ok(toolResult('schema').build.diagnostics.some(d => d.code === 'BF1102'));
    assert.equal(toolResult('create').build.status, 'ok');
    const acceptedApp = accepted(events, state().original);
    assert.equal(acceptedApp.codeComponents.Report.entry, 'components/Report/index.tsx');
});

const duplicate = () => call('duplicate', 'app_code_component', { name: 'Badge', source: state().file.text });

test('after trying to recreate an existing component the assistant can edit its actual entry', async () => {
    const events = await request(duplicate(), first(), say('Updated.'));
    assert.match(toolResult('duplicate').error, /already declared/);
    accepted(events, state().original);
    assert.match((await read()).text, /Interim/);
});

test('after trying to recreate an existing component the assistant can correct its schema without source', async () => {
    const events = await request(duplicate(), call('schema', 'app_code_component', { name: 'Badge', label: 'Updated badge' }), say('Updated.'));
    assert.match(toolResult('duplicate').error, /already declared/);
    assert.equal(accepted(events, state().original).codeComponents.Badge.label, 'Updated badge');
});

test('a no-op schema call cannot turn an unrelated edit into a corrected component', async () => {
    const same = call('same', 'app_code_component', { name: 'Badge' });
    await unchanged(await request(duplicate(), retitle(), same, say('Done.')));
    assert.equal(toolResult('same').build.status, 'ok');
});
