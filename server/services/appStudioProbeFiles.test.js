'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { emptyDefinition } = require('../appStudio/componentSpecs');
const { checkScreenSpec } = require('../appStudio/appTests/kinds/screenSpec.mts');
const { readJourney } = require('../appStudio/testJourney.mts');
const { playFileStep } = require('./appStudioProbeFiles.mts');

const pick = { pickFiles: 'cmp_pick', files: ['one.txt', 'two.csv', 'three.pdf', 'four.json'] };
const download = { download: 'cmp_list', name: 'documents.zip' };
const journey = [pick, download];

function definition() {
    const def = emptyDefinition('File collection');
    def.screens[0].sections[0].children.push(
        { id: 'cmp_pick', type: 'file_dropzone', props: { process: 'collect', accept: '*' } },
        { id: 'cmp_list', type: 'file_batch_queue', props: { downloadMode: 'originals' } },
    );
    return def;
}

test('screen test steps target a local picker and an explicit originals queue', () => {
    const def = definition();
    const target = { screenId: def.screens[0].id };
    const check = () => checkScreenSpec(def, target, { name: 'Files', journey, expect: [{ path: 'dom.text', op: 'contains', value: 'one.txt' }] }, 'persona');
    assert.deepEqual(check().spec.journey, journey);
    const [picker, queue] = def.screens[0].sections[0].children;
    queue.props.downloadMode = 'approved';
    assert.equal(check().key, 'studio_files.fixture_target');
    queue.props.downloadMode = 'originals';
    picker.props.process = 'review';
    assert.equal(check().key, 'studio_files.fixture_target');
    picker.type = 'input_file';
    assert.equal(check().key, 'studio_files.fixture_target');
    assert.ok(readJourney(journey, 'component').error);
});

test('the test format refuses paths, URLs, payloads, scripts and unbounded lists', () => {
    for (const name of ['../test.txt', 'a/b.txt', 'c:\\test.txt', 'https://example.org/a.csv', 'x.sh', 'a.txt\n', 'x'.repeat(71) + '.txt', { path: 'doc.txt' }]) {
        assert.ok(readJourney([{ ...pick, files: [name] }]).error);
    }
    for (const files of [[], new Array(26).fill('test.txt')]) assert.ok(readJourney([{ ...pick, files }]).error);
    for (const s of [{ ...pick, bytes: 'AA' }, { ...download, name: '../out.zip' }, { ...download, download: '* > button' }]) {
        assert.ok(readJourney([s]).error);
    }
});

test('fixtures are generated in memory and a mismatched download fails and is discarded', async () => {
    let files, deleted = false;
    const page = {
        locator: () => ({ first: () => ({ setInputFiles: (items) => { files = items; }, click: async () => {} }) }),
        waitForEvent: async () => ({
            suggestedFilename: () => 'unexpected.zip', url: () => 'blob:local',
            failure: () => null, delete: async () => { deleted = true; },
        }),
    };
    await playFileStep(page, pick, 200);
    assert.deepEqual(files.map(f => f.name), pick.files);
    assert.ok(files.every(f => Buffer.isBuffer(f.buffer) && f.buffer.length > 0));
    const pdf = await require('pdf-lib').PDFDocument.load(files[2].buffer, { updateMetadata: false });
    assert.equal(pdf.getPageCount(), 1);
    assert.deepEqual(pdf.getPage(0).getSize(), { width: 200, height: 200 });
    await assert.rejects(playFileStep(page, download, 200), /expected ZIP/);
    assert.equal(deleted, true);
});

const bundle = path.join(__dirname, '..', 'vendor', 'app-runtime', 'app-runtime.mjs');
const skip = !fs.existsSync(bundle) || !fs.existsSync(require('playwright').chromium.executablePath())
    ? 'needs the built app runtime and local Chromium' : false;

test('the isolated runtime actually selects files and downloads the ZIP without network or host actions', { skip, timeout: 90000 }, async () => {
    const provider = require('./browserProvider');
    provider.__setDepsForTests({ pwtRunner: { getBrowserEndpoint: async () => null } });
    try {
        const { probeScreen } = require('./appStudioRender');
        const def = definition();
        const result = await probeScreen({
            def, model: {}, app: { id: 'app_files', userId: 'owner' }, screenId: def.screens[0].id,
            viewer: { id: 'owner', name: 'Owner', role: 'owner' }, journey,
            onAction: async () => { throw new Error('Unexpected app action'); },
        });
        assert.ok(result.ok, result.reason);
        assert.equal(result.stepFailure, null);
        assert.equal(result.actionFailed, null);
        assert.deepEqual(result.net, []);
        for (const name of pick.files) assert.ok(result.text.includes(name));
    } finally {
        await provider.close();
        provider.__setDepsForTests();
    }
});
