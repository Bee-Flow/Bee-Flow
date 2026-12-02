// The small pure parts of the converter: settings, formats, the profile hardening, the version, the limiter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from './config.mjs';
import { convertToArgument, normaliseFormat, SUPPORTED_FORMATS } from './formats.mjs';
import { BusyError, createLimiter } from './limiter.mjs';
import { HARDENING_ITEMS, withHardening } from './profile.mjs';
import { conversionCommand } from './soffice.mjs';
import { buildIdOf, keySafe } from './version.mjs';

test('settings: defaults, given values, and a bad value falls back with a warning', () => {
    const d = readConfig({});
    assert.deepEqual([d.port, d.concurrency, d.queueMax, d.timeoutMs, d.nice], [8400, 1, 8, 60000, 10]);
    assert.equal(d.maxInputBytes, 50 * 1024 * 1024);
    assert.equal(d.maxOutputBytes, 100 * 1024 * 1024);
    const warnings = [];
    const c = readConfig({ OFFICE_RENDER_CONCURRENCY: '2', OFFICE_RENDER_QUEUE_MAX: '0', OFFICE_RENDER_NICE: '25' }, (m) => warnings.push(m));
    assert.deepEqual([c.concurrency, c.queueMax, c.nice], [2, 0, 10]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /OFFICE_RENDER_NICE/);
});

test('formats: Word, Excel, PowerPoint and their older and open variants, nothing else', () => {
    assert.deepEqual([...SUPPORTED_FORMATS].sort(), ['doc', 'docx', 'odp', 'ods', 'odt', 'ppt', 'pptx', 'rtf', 'xls', 'xlsx']);
    assert.equal(normaliseFormat(' .XLSX '), 'xlsx');
    for (const bad of ['pdf', 'html', 'docm', '', undefined, 3, 'toString', '__proto__']) assert.equal(normaliseFormat(bad), '');
});

test('formats: sheets one page each, decks without notes or hidden slides', () => {
    const calc = convertToArgument('xlsx');
    assert.ok(calc.startsWith('pdf:calc_pdf_Export:'));
    assert.equal(JSON.parse(calc.slice('pdf:calc_pdf_Export:'.length)).SinglePageSheets.value, 'true');
    const deck = JSON.parse(convertToArgument('pptx').slice('pdf:impress_pdf_Export:'.length));
    assert.equal(deck.ExportHiddenSlides.value, 'false');
    assert.equal(deck.ExportNotesPages.value, 'false');
    assert.ok(convertToArgument('docx').startsWith('pdf:writer_pdf_Export:'));
    assert.throws(() => convertToArgument('exe'));
});

test('profile: the hardening goes before the closing tag of what LibreOffice wrote, or into a file of its own', () => {
    const lo = '<?xml version="1.0"?>\n<oor:items xmlns:oor="x">\n<item oor:path="/a"><prop oor:name="b"><value>1</value></prop></item>\n</oor:items>\n';
    const merged = withHardening(lo);
    assert.ok(merged.includes('<value>1</value>'));
    assert.ok(merged.indexOf('DisableMacrosExecution') < merged.lastIndexOf('</oor:items>'));
    const own = withHardening('');
    assert.ok(own.startsWith('<?xml'));
    for (const line of HARDENING_ITEMS) assert.ok(own.includes(line));
    for (const name of ['DisableMacrosExecution', 'DisableActiveContent', 'BlockUntrustedRefererLinks']) {
        assert.ok(HARDENING_ITEMS.some((l) => l.includes(`"${name}"`) && l.includes('<value>true</value>')), name);
    }
});

test('command: under nice, with its own profile, and without nice when it is 0', () => {
    const base = { soffice: '/usr/bin/soffice', profileDir: '/tmp/j/profile', outDir: '/tmp/j/out', inputPath: '/tmp/j/input.docx', format: 'docx' };
    const niced = conversionCommand({ ...base, nice: 10 });
    assert.equal(niced.command, 'nice');
    assert.deepEqual(niced.args.slice(0, 3), ['-n', '10', '/usr/bin/soffice']);
    assert.ok(niced.args.includes('-env:UserInstallation=file:///tmp/j/profile'));
    assert.ok(niced.args.includes('--headless'));
    assert.equal(niced.args.at(-1), '/tmp/j/input.docx');
    assert.equal(conversionCommand({ ...base, nice: 0 }).command, '/usr/bin/soffice');
});

test('version: the build id from versionrc, reduced to key-safe characters', () => {
    assert.equal(buildIdOf('[Version]\nAllLanguages=en-US\nbuildid=2c87e51e/../x\n'), '2c87e51e/../x');
    assert.equal(keySafe('2c87e51e/../x y'), '2c87e51e..xy');
    assert.equal(buildIdOf('nothing'), '');
});

test('limiter: runs up to the limit, queues up to the cap, refuses the rest at once', async () => {
    const limiter = createLimiter({ concurrency: 1, queueMax: 1 });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const order = [];
    const a = limiter.run(async () => { order.push('a'); await gate; });
    const b = limiter.run(async () => { order.push('b'); });
    assert.equal(limiter.active, 1);
    assert.equal(limiter.queued, 1);
    await assert.rejects(limiter.run(async () => order.push('c')), BusyError);
    release();
    await Promise.all([a, b]);
    assert.deepEqual(order, ['a', 'b']);
    assert.equal(limiter.active, 0);
    await limiter.run(async () => { throw new Error('x'); }).catch(() => {});
    assert.equal(limiter.active, 0, 'a failing task gives its slot back');
});
