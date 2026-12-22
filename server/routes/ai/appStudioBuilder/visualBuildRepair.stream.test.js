'use strict';

/** Drive the real compiler, versioned store and stream with scripted model output. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, edits, first, call, say, request, unchanged, accepted, read, saved, event, seen, apps, OWNER, toolResult,
} = require('../../../testUtils/visualBuilder');
const { defaultCodeStore } = require('../../../appStudio/code/codeTree.mts');
const { appSource } = require('../../../appStudio/code/code.testkit.mts');

const component = {
    name: 'Report',
    source: appSource({ '{ title }': './title' }, 'export default function Report(){return <h2>{title}</h2>}'),
    files: [{ path: './title.ts', text: 'export const title: number = "Sales";' }],
};
const helper = 'components/Report/title.ts';
const create = () => call('create', 'app_code_component', component);
const place = () => call('place', 'app_code_screen', { name: 'Totals', component: 'Report' });
const repair = (repairId, path, find, replace) => call('repair', 'app_code_edit', { repairId, path, edits: [{ find, replace }] });

test('a failed creation gets a compiler repair round and can fix just its rejected helper before one save', async () => {
    const { appId, original } = state();
    let repairId, note, readBack, beforeSave, hidden;
    const events = await request(create(), say('Done.'), send => {
        note = JSON.parse(seen.at(-1).text).at(-1).content;
        repairId = toolResult('create').repairId;
        call('candidate', 'app_code_read', { path: helper, repairId })(send);
    }, async send => {
        readBack = toolResult('candidate');
        hidden = await defaultCodeStore().readFile(appId, helper);
        repair(repairId, helper, 'number', 'string')(send);
    }, async send => {
        beforeSave = await saved();
        place()(send);
    }, say('The totals page is ready.'));
    assert.match(note ?? '', /\[STUDIO BUILD\][\s\S]*TS2322/);
    assert.ok(note.includes(helper));
    assert.ok(repairId && readBack.repairId === repairId);
    assert.match(readBack.text, /1\| export const title: number/);
    assert.equal(hidden, null);
    assert.equal(beforeSave.definitionVersion, original.definitionVersion);
    const next = accepted(events, original);
    assert.equal(next.codeComponents.Report.entry, 'components/Report/index.tsx');
    assert.match((await defaultCodeStore().readFile(appId, helper)).text, /title: string/);
    assert.equal(event(events, 'proposal_status')[0].edits[0].name, 'app_code_component');
    const session = await apps.getBuilderSession(appId, OWNER.id);
    assert.ok(session.messages.at(-1).toolCalls[0].corrected);
    assert.ok(!JSON.stringify(session).includes(repairId));
});

test('a green rebuild of unchanged code cannot hide a rejected edit or prevent a targeted fix', async () => {
    const { path, original, file } = state();
    let active, before, build;
    const events = await request(first(), call('bad', 'app_code_edit', edits('Interim', '{unknownVariable}', file.fileVersion + 1)),
        call('again', 'app_code_build', {}), call('active', 'app_code_read', { path }), call('close', 'app_finalize', {}),
        async send => {
            active = toolResult('active');
            build = toolResult('again');
            before = await read();
            repair(toolResult('bad').repairId, path, '{unknownVariable}', 'Final')(send);
        }, say('Fixed.'));
    assert.ok(active?.text.includes('Interim'));
    assert.ok(build.pendingRepair);
    assert.deepEqual(before, file);
    accepted(events, original);
    assert.match((await read()).text, /Final/);
});

test('a corrected unique case mismatch settles only that missing file refusal', async () => {
    const { path, original } = state();
    const wrong = { ...edits('Initial', 'Interim'), path: path.replace('index.tsx', 'Index.tsx') };
    const events = await request(call('wrong', 'app_code_edit', wrong), first(), say('Changed.'));
    assert.ok(seen[1].text.includes(path));
    accepted(events, original);
    assert.match((await read()).text, /Interim/);
});

test('an unrelated edit cannot settle a refusal on another path', async () => {
    const wrong = { ...edits('Initial', 'Interim'), path: 'components/Other/index.tsx' };
    await unchanged(await request(call('wrong', 'app_code_edit', wrong), first(), say('Changed.')));
});

test('a repair may not be applied to a different file or reused in another turn', async () => {
    const { path, appId } = state();
    let repairId;
    const failed = await request(create(), send => {
        repairId = toolResult('create').repairId;
        repair(repairId, path, 'Initial', 'Unexpected')(send);
    }, say('Stopped.'), say('Stopped.'));
    assert.ok(repairId);
    await unchanged(failed);
    const later = await request(call('read', 'app_code_read', { path: helper, repairId }),
        repair(repairId, path, 'Initial', 'Unexpected'), say('Stopped.'));
    await unchanged(later);
    assert.equal(event(later, 'tool_call').filter(c => c.ok).length, 0);
    assert.equal(await defaultCodeStore().readFile(appId, helper), null);
});

test('a missed patch and another type error in a helper do not leave a permanent refusal', async () => {
    let firstId, secondId, types, missed;
    const events = await request(create(), send => {
        firstId = toolResult('create').repairId;
        call('props', 'app_code_types', { component: 'Report', repairId: firstId })(send);
    }, send => {
        types = toolResult('props').types;
        call('miss', 'app_code_edit', { path: helper, repairId: firstId, edits: [{ find: 'absent', replace: 'number' }] })(send);
    }, send => {
        missed = toolResult('miss');
        call('badAgain', 'app_code_edit', { path: helper, repairId: firstId, edits: [{ find: 'number', replace: 'boolean' }] })(send);
    }, send => {
        secondId = toolResult('badAgain').repairId;
        call('outdated', 'app_code_read', { path: helper, repairId: firstId })(send);
    }, send => {
        assert.ok(toolResult('outdated').error);
        call('latest', 'app_code_read', { path: helper, repairId: secondId })(send);
    }, send => {
        call('fix', 'app_code_edit', { path: helper, repairId: secondId, version: toolResult('latest').version, files: [],
            edits: [{ startLine: 1, endLine: 1, replace: 'export const title: string = "Sales";' }] })(send);
    }, place(), say('Fixed.'));
    assert.match(types, /Report/);
    assert.ok(missed.error);
    assert.ok(secondId && firstId !== secondId);
    accepted(events, state().original);
});

test('a later turn gets one bounded diagnostic, without discarded source or a replayable repair id', async () => {
    await unchanged(await request(create(), say('All done.'), say('Stopped.')));
    const id = toolResult('create').repairId;
    const snapshot = await apps.getBuilderSession(state().appId, OWNER.id);
    assert.ok(snapshot.buildFailure);
    assert.ok(!JSON.stringify(snapshot).includes(id));
    assert.ok(!JSON.stringify(snapshot.buildFailure).includes('Sales'));
    seen.length = 0;
    await request(say('I can retry.'));
    const retry = JSON.parse(seen[0].text).map(m => m.content).join('\n');
    assert.match(retry, /previous.*build/i);
    assert.match(retry, /<app-data source="app_code_build">[\s\S]*TS2322/);
    assert.ok(retry.includes(helper));
    assert.ok(!retry.includes(id));
    assert.ok(!retry.includes('export const title'));
    seen.length = 0;
    await request(say('Ready.'));
    assert.ok(!seen[0].text.includes('TS2322'));
});
