import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { collect, composeNames, sidecarNames, templateNames } from './gen-server-settings.mjs';
import { inventory } from './env-inventory.mjs';

const nodeRequire = createRequire(import.meta.url);
const { settings } = nodeRequire('../server/config/serverSettings/catalog.mts');

test('only variable names survive extraction from deployment files', () => {
    assert.deepEqual(templateNames('URL=never-send\n # KEY_1 =optional\nexport NAME="abc"\n# text KEY=no'), ['URL', 'KEY_1', 'NAME']);
    assert.deepEqual(composeNames('# ${COMMENT}\n  url: ${URL:-fallback}\n  token: ${KEY:?missing}\n  cmd: $${INSIDE}'), ['URL', 'KEY']);
    assert.deepEqual(sidecarNames('    name: str = "x"\n    pool_size: int = 5\n    model_config = {"env_prefix": "APP_"}'), ['APP_NAME', 'APP_POOL_SIZE']);
});

test('the names-only index cannot accidentally make an example or a script editable', () => {
    const vars = [
        { name: 'CAP', files: ['core/cap.js'], defaults: ['10'] },
        { name: 'OTHER', files: ['core/other.js'], defaults: ['redacted'] },
        { name: 'DATABASE', files: ['scripts/backup.js'], defaults: [] },
    ];
    const extra = [{ group: 'deployment', file: '.env.example', names: ['CAP', 'OTHER', 'URL', 'URL'] }];
    const editable = new Map([['CAP', { name: 'CAP', group: 'files' }]]);
    const { reference, entries } = collect(vars, extra, editable);
    assert.deepEqual(reference, { server: ['OTHER'], tooling: ['DATABASE'], deployment: ['URL'] });
    assert.deepEqual(entries.get('CAP').files, ['server/core/cap.js', '.env.example']);
    for (const name of ['UNKNOWN', 'URL', 'DATABASE']) {
        assert.throws(() => collect(vars, extra, new Map([[name, { name }]])), /Missing or conflicting/);
    }
});

test('every settings topic, editable name and special zero has a label in both languages', () => {
    const english = nodeRequire('../server/i18n/defaults/en/server_settings.js');
    const { translations, sameAsEnglish } = nodeRequire('../server/i18n/defaults/nl/server_settings.json');
    const groups = new Set(Object.keys(nodeRequire('../server/config/serverSettings/reference.generated.json')));
    function assertLabel(key) {
        const name = 'server_settings.' + key;
        assert.ok(english[name] && (translations[name] || sameAsEnglish.includes(name)), name);
    }
    for (const spec of settings.values()) {
        groups.add(spec.group);
        assertLabel('var.' + spec.name);
        if (spec.zero) assertLabel('zero.' + spec.zero);
        if (spec.kind === 'choice') {
            for (const option of spec.options) assertLabel('option.' + option);
        }
    }
    for (const group of groups) assertLabel('group.' + group);
});

test('dashboard defaults follow numeric literals at the server call sites', () => {
    const variables = inventory(import.meta.dirname + '/..');
    const { reference, entries } = collect(variables);
    const all = [...settings.keys(), ...Object.values(reference).flat()];
    assert.equal(all.length, entries.size);
    assert.equal(new Set(all).size, entries.size);
    for (const { name, defaults } of variables) {
        const spec = settings.get(name);
        if (!spec) continue;
        for (const value of defaults) {
            if (!/^[\d._ *]+$/.test(value)) continue;
            const literal = value.replaceAll('_', '').split('*').reduce((n, m) => n * Number(m), 1);
            assert.equal(spec.defaultValue, literal, name);
        }
    }
});
