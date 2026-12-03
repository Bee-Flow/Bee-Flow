// The small pure parts of the converter: settings, formats, the profile hardening, the version, the limiter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from './config.mjs';
import { convertToArgument, normaliseFormat, SUPPORTED_FORMATS } from './formats.mjs';
import { BusyError, createLimiter, priorityOf } from './limiter.mjs';
import { cgroupCpus, cgroupMemory, deriveConcurrency, readMachine } from './machine.mjs';
import { HARDENING_ITEMS, withHardening } from './profile.mjs';
import { conversionCommand } from './soffice.mjs';
import { buildIdOf, keySafe } from './version.mjs';

test('settings: defaults, given values, and a bad value falls back with a warning', () => {
    const d = readConfig({}, () => {}, () => ({ cpus: 1, memoryBytes: 1024 * 1024 * 1024 }));
    assert.deepEqual([d.port, d.concurrency, d.queueMax, d.timeoutMs, d.nice], [8400, 1, 8, 60000, 10]);
    assert.equal(d.maxInputBytes, 50 * 1024 * 1024);
    assert.equal(d.maxOutputBytes, 100 * 1024 * 1024);
    const warnings = [];
    const c = readConfig({ OFFICE_RENDER_CONCURRENCY: '2', OFFICE_RENDER_QUEUE_MAX: '0', OFFICE_RENDER_NICE: '25' }, (m) => warnings.push(m), () => ({ cpus: 1, memoryBytes: 1 }));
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

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

test('settings: without OFFICE_RENDER_CONCURRENCY the slots follow the CPUs and memory; a set value always wins', () => {
    const machine = (cpus, memoryBytes) => () => ({ cpus, memoryBytes });
    const derived = readConfig({}, () => {}, machine(2, GB));
    assert.deepEqual([derived.concurrency, derived.concurrencySource], [2, 'derived']);
    assert.equal(readConfig({}, () => {}, machine(32, 58 * GB)).concurrency, 4, 'at most four unless set');
    assert.equal(readConfig({}, () => {}, machine(8, 512 * MB)).concurrency, 1, 'no more than the memory holds');
    assert.equal(readConfig({ OFFICE_RENDER_JOB_MEMORY_MB: '200' }, () => {}, machine(8, GB)).concurrency, 4);
    const set = readConfig({ OFFICE_RENDER_CONCURRENCY: '6' }, () => {}, () => { throw new Error('not read when set'); });
    assert.deepEqual([set.concurrency, set.concurrencySource], [6, 'set']);
});

test('machine: whole CPUs and the memory after the wrapper, at least one, at most the cap', () => {
    assert.equal(deriveConcurrency({ cpus: 2, memoryBytes: GB, jobMemoryBytes: 300 * MB, cap: 4 }), 2);
    assert.equal(deriveConcurrency({ cpus: 1.5, memoryBytes: GB, jobMemoryBytes: 300 * MB, cap: 4 }), 1);
    assert.equal(deriveConcurrency({ cpus: 4, memoryBytes: GB, jobMemoryBytes: 300 * MB, cap: 4 }), 3, '(1024 - 64) / 300');
    assert.equal(deriveConcurrency({ cpus: 0.5, memoryBytes: 100 * MB, jobMemoryBytes: 300 * MB, cap: 4 }), 1);
});

test('machine: the cgroup quota and limit (v2 and v1), else what the process sees', () => {
    const files = (map) => (file) => map[file] ?? null;
    assert.equal(cgroupCpus(files({ '/sys/fs/cgroup/cpu.max': '200000 100000\n' })), 2);
    assert.equal(cgroupCpus(files({ '/sys/fs/cgroup/cpu.max': 'max 100000\n' })), null);
    assert.equal(cgroupCpus(files({ '/sys/fs/cgroup/cpu/cpu.cfs_quota_us': '150000', '/sys/fs/cgroup/cpu/cpu.cfs_period_us': '100000' })), 1.5);
    assert.equal(cgroupCpus(files({ '/sys/fs/cgroup/cpu/cpu.cfs_quota_us': '-1', '/sys/fs/cgroup/cpu/cpu.cfs_period_us': '100000' })), null);
    assert.equal(cgroupMemory(files({ '/sys/fs/cgroup/memory.max': '1073741824\n' })), GB);
    assert.equal(cgroupMemory(files({ '/sys/fs/cgroup/memory.max': 'max\n' })), null);
    assert.equal(cgroupMemory(files({ '/sys/fs/cgroup/memory/memory.limit_in_bytes': '9223372036854771712' })), null);
    assert.equal(cgroupMemory(files({})), null);
    const container = readMachine({ read: files({ '/sys/fs/cgroup/cpu.max': '200000 100000', '/sys/fs/cgroup/memory.max': String(GB) }), parallelism: () => 32, totalMemory: () => 64 * GB });
    assert.deepEqual(container, { cpus: 2, memoryBytes: GB });
    assert.deepEqual(readMachine({ read: files({}), parallelism: () => 3, totalMemory: () => 8 * GB }), { cpus: 3, memoryBytes: 8 * GB });
    assert.equal(readMachine({ read: files({ '/sys/fs/cgroup/cpu.max': '800000 100000' }), parallelism: () => 2, totalMemory: () => GB }).cpus, 2, 'a cpuset smaller than the quota wins');
});

/** A limiter with one slot held by a gate; returns the run order and a way to free the slot. */
function heldLimiter(queueMax) {
    const limiter = createLimiter({ concurrency: 1, queueMax });
    const order = [];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const first = limiter.run(async () => { await gate; });
    const job = (name, priority) => limiter.run(async () => { order.push(name); }, { priority });
    return { limiter, order, job, free: () => { release(); return first; } };
}

test('limiter: a free slot goes to the waiting person before work made ahead of need, oldest first within each', async () => {
    const { order, job, free } = heldLimiter(10);
    const jobs = [job('bg1', 'background'), job('bg2', 'background'), job('i1', 'interactive'), job('bg3', 'background'), job('i2', 'interactive')];
    await free();
    await Promise.all(jobs);
    assert.deepEqual(order, ['i1', 'i2', 'bg1', 'bg2', 'bg3']);
});

test('limiter: with the queue full a waiting person takes the place of the newest background job', async () => {
    const { limiter, order, job, free } = heldLimiter(2);
    const bg1 = job('bg1', 'background');
    const bg2 = job('bg2', 'background');
    const person = job('i1', 'interactive');
    await assert.rejects(bg2, BusyError);
    assert.equal(limiter.queued, 2);
    await assert.rejects(job('bg3', 'background'), BusyError, 'background work arriving to a full queue is refused');
    const second = job('i2', 'interactive');
    await assert.rejects(bg1, BusyError, 'the next person takes the last background place');
    await assert.rejects(job('i3', 'interactive'), BusyError, 'once only people wait, a full queue refuses them too');
    await free();
    await Promise.all([person, second]);
    assert.deepEqual(order, ['i1', 'i2']);
});

test('limiter: the priority header, background only when it says so', () => {
    assert.equal(priorityOf('background'), 'background');
    assert.equal(priorityOf(' Background '), 'background');
    for (const other of ['interactive', '', undefined, 'low', ['background']]) assert.equal(priorityOf(other), 'interactive');
});

test('limiter: waiting jobs of one group share a slot, about their share of the slots, never across priorities', async () => {
    const slots = [];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const limiter = createLimiter({
        concurrency: 2, queueMax: 20, batchMax: 3,
        execute: async (items, done) => {
            slots.push(items.join(','));
            if (items[0] === 'hold1' || items[0] === 'hold2') await gate;
            items.forEach((item, i) => done(i, null, item));
        },
    });
    const run = (name, opts) => limiter.run(name, opts);
    const all = [run('hold1', { group: 'writer' }), run('hold2', { group: 'writer' })];
    for (const name of ['w1', 'w2', 'w3', 'w4', 'w5']) all.push(run(name, { group: 'writer' }));
    all.push(run('c1', { group: 'calc' }), run('bw', { group: 'writer', priority: 'background' }), run('x1'), run('x2'));
    release();
    assert.deepEqual(await Promise.all(all), ['hold1', 'hold2', 'w1', 'w2', 'w3', 'w4', 'w5', 'c1', 'bw', 'x1', 'x2']);
    assert.deepEqual(slots.slice(0, 2), ['hold1', 'hold2']);
    assert.deepEqual(slots.slice(2), ['w1,w2,w3', 'w4,w5', 'c1', 'x1', 'x2', 'bw'],
        'nine waiting over two slots: three at most; ungrouped jobs alone; background last');
});

test('limiter: an item the batch never reports, or a batch that throws, fails without holding the slot', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const limiter = createLimiter({
        concurrency: 1, queueMax: 5, batchMax: 4,
        execute: async (items, done) => {
            if (items[0] === 'hold') await gate;
            if (items.includes('boom')) throw new Error('boom');
            done(0, null, items[0]);
        },
    });
    const hold = limiter.run('hold');
    const a = limiter.run('a', { group: 'writer' });
    const b = limiter.run('b', { group: 'writer' });
    release();
    assert.equal(await hold, 'hold');
    assert.equal(await a, 'a');
    await assert.rejects(b, /no result/);
    await assert.rejects(limiter.run('boom', { group: 'writer' }), /boom/);
    assert.equal(limiter.active, 0);
});
