'use strict';

/**
 * The switch for code in the frame (./codePolicy.mts), in the one test form of every feature
 * switch (./featureSwitch.testkit.mts): with it off a browser gets no compiled code of any
 * react_block (nothing is drawn, the builder's draft event included), app_edit_react_block refuses
 * and no other builder tool writes React block code; the code step of an action,
 * which runs on the server in an isolate, is not under it and keeps running.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { appCodeSwitch, definitionForViewer, frameCodeRefusal, withoutFrameCode } = require('./codePolicy.mts');
const { switchMatrix } = require('./featureSwitch.testkit.mts');
const { runCodeStep } = require('./actionExecutor/steps/code.mts');
const { applyToolCall } = require('./builderTools');
const { emptyDefinition } = require('./componentSpecs');
const { isAvailable: isolateAvailable } = require('../automation/codeSandbox.js');

const SOURCE = 'export default function B(_p: BlockProps) { return <p>Hi</p>; }';

function definitionWithBlock() {
    const def = emptyDefinition('Switch');
    def.screens[0].sections[0].children.push({
        id: 'cmp_react0001', type: 'react_block',
        props: { block: { source: SOURCE, compiled: 'module.exports={default:()=>null}', compiledFor: 'sha256:x@y' } },
    });
    return def;
}

const blockOf = (def) => def.screens[0].sections[0].children[0].props.block;

switchMatrix(test, appCodeSwitch, async ({ on, orgId }) => {
    const def = definitionWithBlock();
    const shown = await definitionForViewer(def, orgId);
    if (on) {
        assert.equal(shown, def, 'unchanged when on');
        assert.equal(await frameCodeRefusal(orgId), null);
        return;
    }
    // Off: nothing to draw, the reason where the editor shows a compile error, the stored copy untouched.
    assert.equal(blockOf(shown).compiled, undefined);
    assert.match(blockOf(shown).compileError, /turned off/);
    assert.equal(blockOf(shown).source, SOURCE);
    assert.equal(typeof blockOf(def).compiled, 'string');
    assert.match(await frameCodeRefusal(orgId), /Code in apps/);
});

switchMatrix(test, appCodeSwitch, async ({ on, orgId }) => {
    // The builder tool refuses with the switch off, and changes nothing.
    const wrap = { userId: 'u1', orgId, def: emptyDefinition('Tool'), dataModel: { tables: [] }, datasetIds: [] };
    const parentId = wrap.def.screens[0].sections[0].id;
    const added = await applyToolCall('app_add_components', { parentId, components: [{ tempId: 'r', type: 'react_block' }] }, wrap);
    const res = await applyToolCall('app_edit_react_block', { nodeId: added.ids.r, source: SOURCE }, wrap);
    if (on) {
        assert.ok(!res.error, JSON.stringify(res));
        assert.equal(res.compiled, true);
    } else {
        assert.match(res.error, /turned off/);
        assert.equal(JSON.stringify(wrap.def).includes('<p>Hi</p>'), false);
    }
});

switchMatrix(test, appCodeSwitch, async ({ on, orgId }) => {
    // The generic node tools cannot write React block code either: a new block with a source, or
    // a changed source, is refused and the draft is put back. Code-free edits still go through.
    const wrap = { userId: 'u1', orgId, def: definitionWithBlock(), dataModel: { tables: [] }, datasetIds: [] };
    const parentId = wrap.def.screens[0].sections[0].id;
    const before = JSON.stringify(wrap.def);

    const added = await applyToolCall('app_add_components', { parentId, components: [{ tempId: 'r', type: 'react_block', props: { block: { source: 'export default function N() { return <p>New</p>; }' } } }] }, wrap);
    const changed = await applyToolCall('app_update_component', { id: 'cmp_react0001', props: { block: { source: 'export default function C() { return <p>Changed</p>; }' } } }, wrap);
    if (on) {
        assert.ok(!added.error, JSON.stringify(added));
        assert.ok(!changed.error, JSON.stringify(changed));
        assert.match(JSON.stringify(wrap.def), /<p>New<\/p>/);
        assert.match(JSON.stringify(wrap.def), /<p>Changed<\/p>/);
        return;
    }
    assert.match(added.error, /turned off/);
    assert.match(changed.error, /turned off/);
    assert.equal(JSON.stringify(wrap.def), before, 'the draft is as it was');

    const plain = await applyToolCall('app_add_components', { parentId, components: [{ tempId: 'h', type: 'heading', props: { text: 'Still fine' } }] }, wrap);
    assert.ok(!plain.error, JSON.stringify(plain));
    const empty = await applyToolCall('app_add_components', { parentId, components: [{ tempId: 'e', type: 'react_block' }] }, wrap);
    assert.ok(!empty.error, 'a block without code is no code');
});

switchMatrix(test, appCodeSwitch, async ({ on, orgId }) => {
    // The builder's `draft` event: the owner's editor adopts and draws it.
    const { draftEvent } = require('../usecases/ai/appStudioBuilder/draftEvent.mts');
    const event = await draftEvent({ appId: 'app_1', orgId, version: 3, def: definitionWithBlock() });
    assert.equal(event.appId, 'app_1');
    assert.equal(event.version, 3);
    assert.equal(typeof blockOf(event.definition).compiled === 'string', on);
    if (!on) assert.match(blockOf(event.definition).compileError, /turned off/);
});

switchMatrix(test, appCodeSwitch, async ({ orgId }) => {
    // The code step in the isolate is not under the switch: it runs in every case.
    // The real isolate where it is installed, a stand-in elsewhere.
    const fake = () => ({ isAvailable: () => true, runCode: async () => ({ result: 42, logs: [] }) });
    const deps = isolateAvailable() ? {} : { sandbox: fake };
    const app = { id: 'app_1', userId: 'u_owner', organizationId: orgId };
    const ctx = { viewerId: 'u_owner', role: 'owner', orgId, viewer: { id: 'u_owner', role: 'owner', organizationId: orgId } };
    const res = await runCodeStep(app, { tables: [] }, { kind: 'code', code: 'function main() { return 6 * 7; }' }, ctx, deps);
    assert.deepEqual(res, { ok: true, result: 42 });
});

test('a block without source loses nothing but its compile outcome', () => {
    const def = emptyDefinition('Empty');
    def.screens[0].sections[0].children.push({ id: 'cmp_react0002', type: 'react_block', props: { block: { source: '', compileError: 'x' } } });
    const out = withoutFrameCode(def, 'off');
    assert.deepEqual(blockOf(out), { source: '' });
});
