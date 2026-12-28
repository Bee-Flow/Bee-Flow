'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
// Schema and catalog checks use local fixtures and do not need a Redis subscriber.
delete process.env.REDIS_URL;
const { emptyDefinition, COMPONENT_SPECS } = require('./componentSpecs');
const { STEP_META } = require('./componentSpecs/stepRegistry');
const { canonicalizeAppDefinition } = require('./canonicalize');
const { validateAppDefinition } = require('./validate');
const { envelopeVersionFor } = require('./schemaSince.mts');

const components = ['file_dropzone', 'file_batch_queue', 'pdf_redaction_editor'];
const steps = ['batch_process', 'pdf_ocr', 'pdf_detect_regions', 'pdf_redact_regions', 'zip_files', 'download_files'];
const literal = value => ({ kind: 'static', value });

function screen(workspace = 'review') {
    const raw = emptyDefinition('Review');
    const [section] = raw.screens[0].sections;
    const template = { x: 0.1, y: 0.4, width: 0.4, height: 0.1, anchor: 'Name', page: 1 };
    const settings = { workspace, regions: literal([template]), terms: literal(['Sample']), scanMode: 'auto', language: 'nld+eng' };
    section.children.push(
        { id: 'cmp_pick', type: 'file_dropzone', props: { ...settings, process: 'review', maxFiles: 500 } },
        { id: 'cmp_list', type: 'file_batch_queue', props: { workspace } },
        { id: 'cmp_edit', type: 'pdf_redaction_editor', props: { workspace, view: 'swipe' } },
        { id: 'cmp_save', type: 'button', props: { label: 'Save' }, onClick: 'act_save' },
    );
    raw.actions = { act_save: { kind: 'sequence', steps: [
        { kind: 'zip_files', workspace, resultVar: 'archive', fileName: literal('copies.zip') },
        { kind: 'download_files', workspace, source: { kind: 'formula', expr: 'vars.archive' } },
    ] } };
    return canonicalizeAppDefinition(raw).def;
}

test('an editor, a batch and a download sequence round trip with their rule bindings', () => {
    const def = screen();
    assert.deepEqual(validateAppDefinition(def).errors, []);
    assert.equal(def.schemaVersion, 7);
    assert.equal(envelopeVersionFor(2, [def]), 7);
    assert.deepEqual(canonicalizeAppDefinition(def).def, def);
    const [picker, queue, editor] = def.screens[0].sections[0].children;
    assert.equal(picker.props.regions.value[0].anchor, 'Name');
    assert.equal(picker.props.maxFiles, 500);
    assert.equal(queue.props.downloadMode, 'approved');
    assert.equal(editor.props.view, 'swipe');
    assert.equal(def.actions.act_save.steps[1].source.expr, 'vars.archive');
});

test('each file tool requires the new version on its own and never runs unattended', () => {
    assert.equal(canonicalizeAppDefinition(emptyDefinition('Existing')).def.schemaVersion, 2);
    for (const type of components) {
        const def = emptyDefinition('Example');
        def.screens[0].sections[0].children.push({ id: 'cmp_file', type, props: {} });
        const saved = canonicalizeAppDefinition(def).def;
        assert.equal(saved.schemaVersion, 7);
        assert.equal(COMPONENT_SPECS[type].props.workspace.default, 'files');
        assert.deepEqual(validateAppDefinition(saved).errors, []);
    }
    for (const kind of steps) {
        const def = emptyDefinition('Example');
        def.actions = { act_file: { kind: 'sequence', steps: [{ kind }] } };
        const saved = canonicalizeAppDefinition(def).def;
        assert.equal(saved.schemaVersion, 7);
        assert.deepEqual(validateAppDefinition(saved).errors, []);
        assert.equal(STEP_META[kind].side, 'client');
        for (const trigger of ['background', 'mailboxHook', 'unattended']) assert.equal(STEP_META[kind].policy[trigger], 'refuse');
        for (const trigger of ['mcpRun', 'mcpDryRun', 'test']) assert.equal(STEP_META[kind].policy[trigger], 'skip');
    }
});

test('unsafe workspace names are rejected on both components and action steps', () => {
    for (const name of ['constructor', 'foo.bar', '__proto__', 'one two']) {
        const errors = validateAppDefinition(screen(name)).errors;
        assert.ok(errors.some(e => e.path.includes('.props.workspace')), name);
        assert.ok(errors.some(e => e.path.includes('steps') && e.path.includes('workspace')), name);
    }
});

test('the file step family preserves full named entries and rejected action hints', () => {
    const { applyInspectCatalog } = require('./builderTools/inspectionTools');
    const { addExtensionEntries } = require('./builderTools/extensionHints.mts');
    const { extensions } = applyInspectCatalog({ family: 'fileSteps' });
    const named = applyInspectCatalog({ extensions: steps });
    for (const kind of steps) {
        assert.match(extensions[kind], /workspace: string/);
        assert.equal(extensions[kind], named.extensions[kind]);
        const failure = { error: 'invalid' };
        const action = { kind: 'sequence', steps: [{ kind }] };
        addExtensionEntries('app_set_action', { action }, failure, {});
        assert.ok(failure._fixHint.includes(extensions[kind]), kind);
    }
});

test('drawing review is opt-in and its flags round-trip on the picker and local detection steps', () => {
    const def = screen();
    const [picker] = def.screens[0].sections[0].children;
    const flags = { drawingDetection: true, hideDrawingNumbers: true };
    for (const key of Object.keys(flags)) assert.equal(COMPONENT_SPECS.file_dropzone.props[key].default, false);
    Object.assign(picker.props, flags);
    picker.computed = { hideDrawingNumbers: { kind: 'formula', expr: 'true' } };
    def.actions.act_save.steps = ['batch_process', 'pdf_detect_regions'].map(kind => ({ kind, ...flags }));
    const saved = canonicalizeAppDefinition(def).def;
    assert.deepEqual(validateAppDefinition(saved).errors, []);
    assert.equal(saved.schemaVersion, 10);
    assert.equal(envelopeVersionFor(1, [saved]), 9);
    const [pick] = saved.screens[0].sections[0].children;
    assert.equal(pick.computed.hideDrawingNumbers.expr, 'true');
    for (const key of Object.keys(flags)) {
        assert.equal(pick.props[key], true);
        for (const step of saved.actions.act_save.steps) assert.equal(step[key], true);
    }
});
