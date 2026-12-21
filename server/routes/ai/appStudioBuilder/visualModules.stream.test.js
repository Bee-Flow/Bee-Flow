'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { state, edits, first, call, say, request, unchanged, accepted, read, event, seen } = require('../../../testUtils/visualBuilder');
const { defaultCodeStore } = require('../../../appStudio/code/codeTree.mts');
const { visualParts, readVisualBundle } = require('../../../shared/appDefinition/visualBundle.mts');

const large = '// More logic\n'.repeat(220);
const helper = { path: './hooks/useMessage.ts', text: 'export function useMessage(){ return "Updated"; }' };

test('an oversized targeted change is repaired as related modules in one revision, including editable children', async () => {
    const { appId, file, original } = state();
    const source = [
        'import { Title } from "./parts/Title";',
        'import { useMessage } from "./hooks/useMessage";',
        'import styles from "./Badge.module.css";',
        'export default function Badge(){ const text = useMessage();',
        'return <section className={styles.card}><Title text={text}/><button data-bf-part="button">{text}</button></section>; }',
    ].join('\n');
    const changed = {
        ...edits(file.text, source),
        files: [
            helper,
            { path: './parts/Title.tsx', text: 'export function Title({text}:{text:string}){ return <h2>{text}</h2> }' },
            { path: './Badge.module.css', text: '.card { display: grid; gap: 12px }' },
        ],
    };
    const events = await request(
        call('too_big', 'app_code_edit', edits(file.text, large + file.text)), say('Done.'),
        call('split', 'app_code_edit', changed), say('Checked the new view.')
    );
    assert.ok(seen.some(s => s.text.includes('[STUDIO MODULES]')));
    const result = accepted(events, original);
    assert.ok(event(events, 'tool_call').some(e => e.name === 'app_code_edit' && !e.ok));
    const store = defaultCodeStore();
    assert.deepEqual((await store.listFiles(appId)).map(f => f.path).sort(), [
        'components/Badge/Badge.module.css', 'components/Badge/hooks/useMessage.ts',
        'components/Badge/index.tsx', 'components/Badge/parts/Title.tsx',
    ]);
    const current = await read();
    assert.equal(current.fileVersion, file.fileVersion + 1);
    const bundle = await store.getBlob(appId, result.code.bundle);
    const parts = visualParts(readVisualBundle(bundle.toString('utf8')).catalog, 'Badge');
    assert.ok(parts.some(p => p.tag === 'h2'));
    assert.ok(parts.some(p => p.tag === 'button'));
});

test('one oversized helper refuses the entire change even if another module already passed', async () => {
    const { path, file } = state();
    const events = await request(first(), call('bad', 'app_code_write', {
        path, text: file.text, version: file.fileVersion + 1, files: [helper, { path: 'lib/oversized.ts', text: large }],
    }), say('Stopped.'), say('Unable to finish.'));
    await unchanged(events);
    const files = await defaultCodeStore().listFiles(state().appId);
    assert.deepEqual(files.map(f => f.path), [path]);
});

test('first creation remains private if the assistant tries to condense instead of splitting', async () => {
    const create = source => ({ name: 'Report', source: source + '\nexport default function Report(){return <h2>Report</h2>}' });
    const events = await request(call('initial', 'app_code_component', create(large)), say('Okay.'),
        call('retry', 'app_code_component', create('//' + 'x'.repeat(15000))), say('Stopped.'));
    await unchanged(events);
    assert.equal(seen.at(-1).text.split('[STUDIO MODULES]').length - 1, 1, 'one repair request in the full conversation');
});
