'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, edits, call, say, request, unchanged, accepted, read, seen, toolResult, retitle,
} = require('../../../testUtils/visualBuilder');

test('a regenerated batch may put a helper first if it actually fixes the rejected entry', async () => {
    const { path, file, original } = state();
    const module = 'components/Badge/caption.ts';
    const entry = 'import { caption } from "./caption";\n' + file.text.replace('Initial', '{caption}');
    const bad = call('bad', 'app_code_write', { path, text: entry, version: file.fileVersion,
        files: [{ path: module, text: 'export const caption: number = "Updated";' }] });
    const fixed = call('fixed', 'app_code_write', { path: module, text: 'export const caption = "Updated";',
        files: [{ path: './index.tsx', text: entry, version: file.fileVersion }] });
    const events = await request(bad, fixed, say('Updated.'));
    assert.ok(toolResult('bad').error);
    assert.equal(toolResult('fixed').build.status, 'ok');
    accepted(events, original);
    assert.match((await read()).text, /\{caption\}/);
});

test('listing unchanged bytes in an unrelated batch cannot clear a failed edit', async () => {
    const { path, file } = state();
    const unrelated = call('unrelated', 'app_code_write', { path: 'components/Badge/other.ts', text: 'export const value = 2;',
        files: [{ path, text: file.text, version: file.fileVersion }] });
    await unchanged(await request(call('bad', 'app_code_edit', edits('Initial', '{missingLabel}')), unrelated, say('Done.')));
    assert.equal(toolResult('unrelated').build.status, 'ok');
});

test('a successful repair settles every file that changed in the replayed batch', async () => {
    const { file, original } = state();
    const module = 'components/Badge/caption.ts';
    const entry = 'import { caption } from "./caption";\n' + file.text.replace('Initial', '{caption}');
    const badEntry = call('badEntry', 'app_code_edit', edits('Initial', '{missingLabel}'));
    const badBatch = call('badBatch', 'app_code_write', { path: module, text: 'export const caption: number = "Updated";',
        files: [{ path: './index.tsx', text: entry, version: file.fileVersion }] });
    const events = await request(badEntry, badBatch, send => {
        call('repair', 'app_code_edit', { path: module, repairId: toolResult('badBatch').repairId,
            edits: [{ find: 'number', replace: 'string' }] })(send);
    }, say('Updated.'));
    assert.equal(toolResult('repair').build.status, 'ok');
    accepted(events, original);
    assert.match((await read()).text, /\{caption\}/);
});

test('resending the unchanged primary file cannot turn an unrelated title edit into a corrected proposal', async () => {
    const { path, file } = state();
    const events = await request(retitle(), call('bad', 'app_code_edit', edits('Initial', '{missingLabel}')),
        call('unchanged', 'app_code_write', { path, text: file.text, version: file.fileVersion }), say('Ready.'), say('Stopped.'));
    await unchanged(events);
    assert.equal(toolResult('unchanged').build.status, 'ok');
    assert.ok(seen.at(-1).text.includes('[STUDIO BUILD]'));
});

function repairHelper() {
    const { path, file } = state();
    const helper = 'components/Badge/caption.ts';
    return [
        call('brokenBatch', 'app_code_write', { path, text: file.text, version: file.fileVersion,
            files: [{ path: helper, text: 'export const caption: number = "Updated";' }] }),
        send => call('correctHelper', 'app_code_edit', { path: helper, repairId: toolResult('brokenBatch').repairId,
            edits: [{ find: 'number', replace: 'string' }] })(send),
        say('Fixed.'),
    ];
}

test('if only the related file changed, editing that file repairs the rejected batch', async () => {
    const { original, file, appId } = state();
    const events = await request(...repairHelper());
    assert.equal(toolResult('correctHelper').build.status, 'ok');
    accepted(events, original);
    assert.deepEqual(await read(), file);
    const store = require('../../../appStudio/code/codeTree.mts').defaultCodeStore();
    assert.match((await store.readFile(appId, 'components/Badge/caption.ts')).text, /caption: string/);
});

test('a helper repair leaves an independent failure on the unchanged entry unresolved', async () => {
    const events = await request(call('entry', 'app_code_edit', edits('Initial', '{missingLabel}')), ...repairHelper());
    assert.equal(toolResult('correctHelper').build.status, 'ok');
    await unchanged(events);
});

test('a rejected read cannot patch active lines if the edit drops repairId', async () => {
    const { path, file, original } = state();
    const initial = [
        'export default function Badge() {', '    const title = "Initial";',
        '    return <button data-bf-part="button">{title}</button>;', '}',
    ].join('\n');
    const proposed = initial.replace('const title = "Initial"', 'const title: number = "Updated"').replace('{title}', 'New label {title}');
    const changes = [{ startLine: 2, endLine: 2, replace: '    const title: string = "Updated";' }];
    let activeVersion, candidate, missing;
    const events = await request(call('prepare', 'app_code_write', { path, version: file.fileVersion, text: initial }), send => {
        activeVersion = toolResult('prepare').version;
        call('broken', 'app_code_write', { path, version: activeVersion, text: proposed })(send);
    }, send => {
        call('candidate', 'app_code_read', { path, repairId: toolResult('broken').repairId })(send);
    }, send => {
        candidate = toolResult('candidate');
        call('wrong', 'app_code_edit', { path, version: candidate.version, edits: changes })(send);
    }, send => {
        missing = toolResult('wrong');
        call('fix', 'app_code_edit', { path, repairId: candidate.repairId, version: candidate.version, edits: changes })(send);
    }, say('Fixed.'));
    assert.ok(missing.error, 'the active file must reject the version of the rejected text');
    assert.match(missing._fixHint, /repairId/);
    assert.ok(Number.isSafeInteger(candidate.version));
    assert.notEqual(activeVersion, candidate.version);
    assert.equal(toolResult('fix').build.status, 'ok');
    accepted(events, original);
    assert.match((await read()).text, /New label \{title\}/);
});

function withCaption(id, helper, declare) {
    const { file, path } = state();
    const text = 'import { caption } from "./caption";\n' + file.text.replace('Initial', '{caption}');
    const files = [{ path: helper, text: 'export const caption = "Updated";' }];
    const entry = { path, text, version: file.fileVersion };
    return declare ? call(id, 'app_code_component', { name: 'Badge', files: [entry, ...files] })
        : call(id, 'app_code_write', { ...entry, files });
}

for (const [invalid, declare] of [['./caption.js', false], ['caption.ts', true]]) {
    test(`a helper refused at ${invalid} can move to a legal path in a corrected batch`, async () => {
        const events = await request(withCaption('bad', invalid, declare), withCaption('fixed', './caption.ts', !declare), say('Done.'));
        assert.ok(toolResult('bad').error);
        assert.equal(toolResult('fixed').build.status, 'ok');
        accepted(events, state().original);
        assert.match((await read()).text, /\{caption\}/);
    });
}

test('a renamed helper refusal stays open if the entry is merely resent unchanged', async () => {
    const { file, path } = state();
    const noop = call('noop', 'app_code_write', { path, version: file.fileVersion, text: file.text });
    await unchanged(await request(withCaption('bad', './caption.js', false), retitle(), noop, say('Done.')));
});
