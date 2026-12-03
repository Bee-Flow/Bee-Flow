// @ts-check
/**
 * How long people wait for a preview when many files arrive at once: run by hand against a real LibreOffice,
 * never in CI. Linux only (it reads /proc and pins with taskset).
 *
 *   OFFICE_TEST_SOFFICE=<soffice> node office-render/bench/load.mjs [options]
 *     --sections single,startup,load,priority,range,batch   what to run (default: all)
 *     --files <dir>        the small test files (.docx, .pptx, .xlsx) of the "small" mix (default: generated)
 *     --fixtures <dir>     where the large files are made, and reused on the next run (default: a temp dir)
 *     --runs <n>           conversions per file in single/startup/range/batch (default 3)
 *     --concurrency 1,2,3,4   sidecar slots to try under load; "auto" leaves OFFICE_RENDER_CONCURRENCY unset
 *     --counts 10,30       simultaneous requests of the small mix (the large mix always sends 10)
 *     --kinds docx,pptx    file kinds in the load and priority mixes (default docx,pptx: see "Workbooks" below)
 *     --pins all,0-1       CPU sets to pin the sidecar to with taskset ("all" = not pinned)
 *     --env KEY=VALUE      extra sidecar setting (repeatable)
 *     --intake auto|all|<n>  requests in flight at the sidecar at once, the rest held back like the server's
 *                          queue holds them (interactive first): auto = the `intake` its /health reports (all
 *                          when it reports none: an older sidecar, whose server kept it busy without batching)
 *     --sidecar <dir>      the sidecar's src directory to run under load (default: this checkout's), e.g. an
 *                          export of an earlier commit for a before/after comparison
 *     --out <file.json>    all numbers as JSON as well
 *
 * Sections:
 *   single    one conversion per file through the real converter (src/soffice.mjs): wall time and peak memory
 *             of its process group;
 *   startup   the fixed cost of a conversion: copying the profile template, and an office process that starts,
 *             initialises and stops without a file (--terminate_after_init);
 *   load      the sidecar's own Node process (src/main.mjs) on a free port, N requests sent at the same moment:
 *             time to the first, median, p95 and last answer, peak memory (RSS and PSS) of the whole process
 *             tree, average cores used; per CPU set and concurrency;
 *   priority  eight conversions made ahead of need queued, then one a person is waiting for: how long that
 *             person waits (X-Office-Priority header);
 *   range     the first three pages of the large deck and document against the whole file;
 *   batch     five small files in one office process against five processes.
 *
 * Workbooks: the LibreOffice development build this was first run with loads about one in two to four
 * spreadsheets in 8-10 s at 3.4 GB instead of 0.4 s, whatever their content; a workbook in a load mix measures
 * that, not the queue. Add xlsx to --kinds to include them anyway.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFixtures, pdfPageCount } from '../src/fixtures.mjs';
import { convertToArgument } from '../src/formats.mjs';
import { bakeProfile, userInstallationArg } from '../src/profile.mjs';
import { createSofficeConverter } from '../src/soffice.mjs';
import { makeBigFixtures } from './bigFixtures.mjs';
import { cpuSeconds, groupSampler, treeMemory } from './procfs.mjs';

const soffice = process.env.OFFICE_TEST_SOFFICE || '';
if (!soffice) {
    process.stderr.write('Set OFFICE_TEST_SOFFICE to a soffice binary.\n');
    process.exit(2);
}
const HERE = path.dirname(fileURLToPath(import.meta.url));

/** --name value pairs; a repeated name collects its values. */
function parseArgs(/** @type {string[]} */ argv) {
    /** @type {Record<string, string[]>} */
    const out = {};
    for (let i = 0; i < argv.length; i += 2) {
        const name = argv[i].startsWith('--') ? argv[i].slice(2) : '';
        if (!name || argv[i + 1] === undefined) throw new Error(`bad argument near ${argv[i]}`);
        (out[name] ??= []).push(argv[i + 1]);
    }
    return out;
}
const args = parseArgs(process.argv.slice(2));
const one = (/** @type {string} */ name, /** @type {string} */ fallback) => args[name]?.[0] ?? fallback;
const list = (/** @type {string} */ name, /** @type {string} */ fallback) => one(name, fallback).split(',').map((s) => s.trim()).filter(Boolean);
const SECTIONS = new Set(list('sections', 'single,startup,load,priority,range,batch'));
const RUNS = Number(one('runs', '3'));
const CONCURRENCY = list('concurrency', '1,2,3,4');
const COUNTS = list('counts', '10,30').map(Number);
const PINS = list('pins', 'all,0-1');
const KINDS = new Set(list('kinds', 'docx,pptx'));
const INTAKE = one('intake', 'auto');
const ofKinds = (/** @type {Record<string, string>} */ files) => Object.values(files).filter((f) => KINDS.has(extOf(f)));
const EXTRA_ENV = Object.fromEntries((args.env ?? []).map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]));

const ms = (/** @type {number} */ n) => Math.round(n);
const sorted = (/** @type {number[]} */ xs) => [...xs].sort((a, b) => a - b);
const pct = (/** @type {number[]} */ xs, /** @type {number} */ p) => sorted(xs)[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)];
const median = (/** @type {number[]} */ xs) => pct(xs, 50);
const extOf = (/** @type {string} */ file) => path.extname(file).slice(1).toLowerCase();

/** @type {Record<string, unknown>} */
const results = { sidecar: one('sidecar', 'this checkout'), machine: `${os.cpus()[0]?.model ?? '?'} x${os.cpus().length}`, soffice, at: new Date().toISOString() };

async function smallFiles(/** @type {string} */ dir) {
    const given = one('files', '');
    if (!given) {
        const made = await makeFixtures(soffice, path.join(dir, 'small'));
        return { docx: made.doc, pptx: made.deck, xlsx: made.book };
    }
    /** @type {Record<string, string>} */
    const out = {};
    for (const name of (await fs.readdir(given)).sort()) {
        const ext = extOf(name);
        if (['docx', 'pptx', 'xlsx'].includes(ext) && !out[ext]) out[ext] = path.join(given, name);
    }
    return out;
}

/** One file through the real converter `runs` times. */
async function convertOnce(/** @type {string} */ dir, /** @type {string} */ template, /** @type {string} */ file) {
    const jobDir = await fs.mkdtemp(path.join(dir, 'job-'));
    const inputPath = path.join(jobDir, `input.${extOf(file)}`);
    await fs.copyFile(file, inputPath);
    const s = groupSampler();
    const convert = createSofficeConverter({ soffice, profileTemplate: template, timeoutMs: 300_000, nice: 0, onSpawn: s.onSpawn });
    const t0 = performance.now();
    const out = await convert({ jobDir, inputPath, format: extOf(file) });
    const wall = performance.now() - t0;
    const peakKb = await s.stop();
    const pdf = await fs.readFile(out);
    await fs.rm(jobDir, { recursive: true, force: true });
    return { wall, peakKb, pages: pdfPageCount(pdf), pdfKb: pdf.length / 1024 };
}

async function single(/** @type {string} */ dir, /** @type {string} */ template, /** @type {Record<string, string>} */ files) {
    const rows = [];
    console.log('\n## One conversion per file (cold office process every time)\n\n| file | input | pages | wall ms (median, min-max) | peak RSS MB |\n|---|---|---|---|---|');
    for (const [name, file] of Object.entries(files)) {
        const runs = [];
        for (let i = 0; i < RUNS; i++) runs.push(await convertOnce(dir, template, file));
        const walls = runs.map((r) => r.wall);
        const row = { name, inputKb: (await fs.stat(file)).size / 1024, pages: runs[0].pages, medianMs: median(walls), minMs: Math.min(...walls), maxMs: Math.max(...walls), peakMb: Math.max(...runs.map((r) => r.peakKb)) / 1024 };
        rows.push(row);
        console.log(`| ${name} | ${row.inputKb.toFixed(0)} KB | ${row.pages} | ${ms(row.medianMs)} (${ms(row.minMs)}-${ms(row.maxMs)}) | ${row.peakMb.toFixed(0)} |`);
    }
    results.single = rows;
}

/** An office process that starts with a fresh profile copy and stops after initialising, no file. */
async function startup(/** @type {string} */ dir, /** @type {string} */ template) {
    const copies = [];
    const inits = [];
    for (let i = 0; i < RUNS + 1; i++) {
        const profile = path.join(dir, `startup-${i}`);
        const c0 = performance.now();
        await fs.cp(template, profile, { recursive: true });
        const c1 = performance.now();
        await new Promise((resolve, reject) => {
            const child = spawn(soffice, [userInstallationArg(profile), '--headless', '--invisible', '--nologo', '--nodefault', '--nolockcheck', '--norestore', '--terminate_after_init'], {
                stdio: 'ignore', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: profile, LANG: 'C.UTF-8', SAL_USE_VCLPLUGIN: 'svp' },
            });
            child.on('error', reject);
            child.on('exit', resolve);
        });
        if (i > 0) { copies.push(c1 - c0); inits.push(performance.now() - c1); }
        await fs.rm(profile, { recursive: true, force: true });
    }
    results.startup = { copyMedianMs: median(copies), initMedianMs: median(inits), initMinMs: Math.min(...inits), initMaxMs: Math.max(...inits) };
    console.log(`\n## Fixed cost per conversion\n\nprofile copy median ${ms(median(copies))} ms; office start + initialise + stop, no file: median ${ms(median(inits))} ms (${ms(Math.min(...inits))}-${ms(Math.max(...inits))})`);
}

const freePort = () => new Promise((resolve) => {
    const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = /** @type {import('node:net').AddressInfo} */ (s.address()); s.close(() => resolve(port)); });
});

/** The sidecar's own process, pinned to `pin` unless it is "all". */
async function startSidecar(/** @type {string} */ dir, /** @type {string} */ template, /** @type {string} */ pin, /** @type {string} */ concurrency) {
    const port = /** @type {number} */ (await freePort());
    /** @type {Record<string, string | undefined>} */
    const env = { ...process.env, OFFICE_RENDER_PORT: String(port), OFFICE_RENDER_SOFFICE: soffice, OFFICE_RENDER_PROFILE_TEMPLATE: template,
        OFFICE_RENDER_WORK_DIR: dir, OFFICE_RENDER_QUEUE_MAX: '1000', OFFICE_RENDER_TIMEOUT_MS: '300000', ...EXTRA_ENV };
    if (concurrency === 'auto') delete env.OFFICE_RENDER_CONCURRENCY; else env.OFFICE_RENDER_CONCURRENCY = concurrency;
    const main = path.join(one('sidecar', path.join(HERE, '..', 'src')), 'main.mjs');
    const child = pin === 'all'
        ? spawn(process.execPath, [main], { env, stdio: ['ignore', 'pipe', 'inherit'] })
        : spawn('taskset', ['-c', pin, process.execPath, main], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    /** @type {Record<string, unknown>} */
    const listening = await new Promise((resolve, reject) => {
        let buf = '';
        child.stdout.on('data', (d) => {
            buf += String(d);
            const line = buf.split('\n').find((l) => l.includes('"listening"'));
            if (line) resolve(JSON.parse(line));
        });
        child.on('exit', (code) => reject(new Error(`sidecar exited with ${code}`)));
    });
    child.stdout.resume();
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    const intake = INTAKE === 'all' ? Infinity : INTAKE === 'auto' ? (Number(health.intake) || Infinity) : Number(INTAKE);
    return { child, base: `http://127.0.0.1:${port}`, pid: /** @type {number} */ (child.pid), concurrency: listening.concurrency, intake };
}

/** At most `n` holders at once; a waiting interactive one goes before a waiting background one (the server's queue). */
function gate(/** @type {number} */ n) {
    let inside = 0;
    /** @type {{ interactive: Array<() => void>, background: Array<() => void> }} */
    const waiting = { interactive: [], background: [] };
    return {
        enter: (/** @type {string | undefined} */ priority) => new Promise((resolve) => {
            if (inside < n) { inside += 1; resolve(undefined); } else waiting[priority === 'background' ? 'background' : 'interactive'].push(() => resolve(undefined));
        }),
        leave: () => { const next = waiting.interactive.shift() ?? waiting.background.shift(); if (next) next(); else inside -= 1; },
    };
}

/**
 * Send every request of `plan` at its offset from one start, at most `intake` in flight; each answer's time from that start.
 * @param {{ base: string, intake: number }} sidecar
 * @param {Array<{ file: string, bytes: Buffer, at?: number, priority?: string }>} plan
 */
async function burst({ base, intake }, plan) {
    const t0 = performance.now();
    const door = gate(intake);
    return Promise.all(plan.map(async ({ file, bytes, at = 0, priority }) => {
        if (at) await new Promise((resolve) => setTimeout(resolve, at));
        await door.enter(priority);
        try {
            const headers = priority ? { 'X-Office-Priority': priority } : {};
            const res = await fetch(`${base}/convert?format=${extOf(file)}`, { method: 'POST', body: bytes, headers });
            await res.arrayBuffer();
            return { status: res.status, doneMs: performance.now() - t0, waitMs: performance.now() - t0 - at, priority };
        } finally {
            door.leave();
        }
    }));
}

/** Peak memory of a process tree while `work` runs, and the cores it used on average. */
async function measured(/** @type {number} */ pid, /** @type {() => Promise<any>} */ work) {
    let peakRss = 0;
    let peakPss = 0;
    let peakProcs = 0;
    let running = true;
    const sampling = (async () => {
        while (running) {
            const m = await treeMemory(pid);
            peakRss = Math.max(peakRss, m.rss); peakPss = Math.max(peakPss, m.pss); peakProcs = Math.max(peakProcs, m.processes);
            await new Promise((resolve) => setTimeout(resolve, 25));
        }
    })();
    const cpu0 = await cpuSeconds(pid);
    const t0 = performance.now();
    const out = await work();
    const wallS = (performance.now() - t0) / 1000;
    const cores = ((await cpuSeconds(pid)) - cpu0) / wallS;
    running = false;
    await sampling;
    return { out, peakRssMb: peakRss / 1024, peakPssMb: peakPss / 1024, peakProcesses: peakProcs, cores };
}

async function load(/** @type {string} */ dir, /** @type {string} */ template, /** @type {Record<string, string>} */ small, /** @type {Record<string, string>} */ big) {
    const rows = [];
    console.log('\n## Simultaneous requests (times in ms from the moment all were sent)\n\n| CPUs | slots | in flight | mix | n | first | median | p95 | last | refused | peak RSS MB | peak PSS MB | cores |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    const mixes = [
        ...COUNTS.map((n) => ({ mix: 'small', n, files: ofKinds(small) })),
        { mix: 'large', n: 10, files: ofKinds(big) },
    ];
    for (const pin of PINS) {
        for (const concurrency of CONCURRENCY) {
            const sidecar = await startSidecar(dir, template, pin, concurrency);
            try {
                for (const { mix, n, files } of mixes) {
                    const bytes = await Promise.all(files.map((f) => fs.readFile(f)));
                    const plan = Array.from({ length: n }, (_, i) => ({ file: files[i % files.length], bytes: bytes[i % files.length] }));
                    const m = await measured(sidecar.pid, () => burst(sidecar, plan));
                    const done = m.out.filter((r) => r.status === 200).map((r) => r.doneMs);
                    const row = { cpus: pin, slots: sidecar.concurrency, inFlight: sidecar.intake, mix, n, firstMs: Math.min(...done), medianMs: median(done), p95Ms: pct(done, 95), lastMs: Math.max(...done),
                        refused: m.out.filter((r) => r.status !== 200).length, peakRssMb: m.peakRssMb, peakPssMb: m.peakPssMb, cores: m.cores };
                    rows.push(row);
                    console.log(`| ${pin} | ${row.slots} | ${Number.isFinite(row.inFlight) ? row.inFlight : 'all'} | ${mix} | ${n} | ${ms(row.firstMs)} | ${ms(row.medianMs)} | ${ms(row.p95Ms)} | ${ms(row.lastMs)} | ${row.refused} | ${row.peakRssMb.toFixed(0)} | ${row.peakPssMb.toFixed(0)} | ${row.cores.toFixed(1)} |`);
                }
            } finally {
                sidecar.child.kill('SIGTERM');
            }
        }
    }
    results.load = rows;
}

/** Eight conversions made ahead of need, then (50 ms later) one somebody is looking at. */
async function priority(/** @type {string} */ dir, /** @type {string} */ template, /** @type {Record<string, string>} */ small) {
    const rows = [];
    console.log('\n## A person waiting behind eight conversions made ahead of need\n\n| CPUs | slots | waiting person: ms | ahead-of-need: last ms |\n|---|---|---|---|');
    const files = ofKinds(small);
    const bytes = await Promise.all(files.map((f) => fs.readFile(f)));
    for (const pin of PINS) {
        const sidecar = await startSidecar(dir, template, pin, CONCURRENCY.includes('auto') ? 'auto' : '2');
        try {
            const plan = [
                ...Array.from({ length: 8 }, (_, i) => ({ file: files[i % files.length], bytes: bytes[i % files.length], priority: 'background' })),
                { file: files[0], bytes: bytes[0], at: 50, priority: 'interactive' },
            ];
            const out = await burst(sidecar, plan);
            const person = out.find((r) => r.priority === 'interactive');
            const row = { cpus: pin, slots: sidecar.concurrency, personMs: person?.waitMs ?? NaN, backgroundLastMs: Math.max(...out.filter((r) => r.priority === 'background').map((r) => r.doneMs)) };
            rows.push(row);
            console.log(`| ${pin} | ${row.slots} | ${ms(row.personMs)} | ${ms(row.backgroundLastMs)} |`);
        } finally {
            sidecar.child.kill('SIGTERM');
        }
    }
    results.priority = rows;
}

/** One office process with a custom --convert-to argument over the given inputs; its wall time. */
async function rawConvert(/** @type {string} */ dir, /** @type {string} */ template, /** @type {string[]} */ inputs, /** @type {string} */ convertTo) {
    const jobDir = await fs.mkdtemp(path.join(dir, 'raw-'));
    const profile = path.join(jobDir, 'profile');
    await fs.cp(template, profile, { recursive: true });
    const t0 = performance.now();
    await new Promise((resolve, reject) => {
        const child = spawn(soffice, [userInstallationArg(profile), '--headless', '--invisible', '--nologo', '--nodefault', '--nolockcheck', '--norestore',
            '--convert-to', convertTo, '--outdir', path.join(jobDir, 'out'), ...inputs], {
            stdio: 'ignore', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: jobDir, LANG: 'C.UTF-8', SAL_USE_VCLPLUGIN: 'svp' },
        });
        child.on('error', reject);
        child.on('exit', resolve);
    });
    const wall = performance.now() - t0;
    const outs = await fs.readdir(path.join(jobDir, 'out')).catch(() => []);
    const pages = outs.length ? pdfPageCount(await fs.readFile(path.join(jobDir, 'out', outs[0]))) : 0;
    await fs.rm(jobDir, { recursive: true, force: true });
    return { wall, pages, outputs: outs.length };
}

/** The --convert-to argument with a PageRange added to the export options. */
function withPageRange(/** @type {string} */ format, /** @type {string} */ range) {
    const arg = convertToArgument(format);
    const at = arg.indexOf('{');
    const options = JSON.parse(arg.slice(at));
    return `${arg.slice(0, at)}${JSON.stringify({ ...options, PageRange: { type: 'string', value: range } })}`;
}

async function range(/** @type {string} */ dir, /** @type {string} */ template, /** @type {Record<string, string>} */ big) {
    const rows = [];
    console.log('\n## First pages against the whole file\n\n| file | whole: ms (pages) | pages 1-3: ms (pages) |\n|---|---|---|');
    for (const [name, file] of Object.entries(big)) {
        const whole = [];
        const first = [];
        for (let i = 0; i < RUNS; i++) {
            whole.push(await rawConvert(dir, template, [file], convertToArgument(extOf(file))));
            first.push(await rawConvert(dir, template, [file], withPageRange(extOf(file), '1-3')));
        }
        const row = { name, wholeMs: median(whole.map((r) => r.wall)), wholePages: whole[0].pages, firstMs: median(first.map((r) => r.wall)), firstPages: first[0].pages };
        rows.push(row);
        console.log(`| ${name} | ${ms(row.wholeMs)} (${row.wholePages}) | ${ms(row.firstMs)} (${row.firstPages}) |`);
    }
    results.range = rows;
}

async function batch(/** @type {string} */ dir, /** @type {string} */ template, /** @type {Record<string, string>} */ small) {
    const rows = [];
    console.log('\n## Five files of one kind: one office process against five\n\n| kind | five processes: ms | one process: ms |\n|---|---|---|');
    for (const [ext, file] of Object.entries(small)) {
        const copies = path.join(dir, `batch-${ext}`);
        await fs.mkdir(copies, { recursive: true });
        const inputs = [];
        for (let i = 0; i < 5; i++) { const p = path.join(copies, `f${i}.${ext}`); await fs.copyFile(file, p); inputs.push(p); }
        const separate = [];
        const together = [];
        for (let r = 0; r < RUNS; r++) {
            const t0 = performance.now();
            for (const input of inputs) await rawConvert(dir, template, [input], convertToArgument(ext));
            separate.push(performance.now() - t0);
            together.push((await rawConvert(dir, template, inputs, convertToArgument(ext))).wall);
        }
        const row = { kind: ext, separateMs: median(separate), togetherMs: median(together) };
        rows.push(row);
        console.log(`| ${ext} | ${ms(row.separateMs)} | ${ms(row.togetherMs)} |`);
    }
    results.batch = rows;
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'office-render-load-'));
try {
    console.log(`soffice: ${soffice}\nmachine: ${results.machine}, ${(os.totalmem() / 2 ** 30).toFixed(0)} GB\nruns: ${RUNS}`);
    const template = path.join(dir, 'template');
    await bakeProfile(soffice, template);
    const small = await smallFiles(dir);
    const big = await makeBigFixtures(soffice, one('fixtures', path.join(dir, 'big')));
    if (SECTIONS.has('single')) await single(dir, template, { ...small, ...big });
    if (SECTIONS.has('startup')) await startup(dir, template);
    if (SECTIONS.has('load')) await load(dir, template, small, big);
    if (SECTIONS.has('priority')) await priority(dir, template, small);
    if (SECTIONS.has('range')) await range(dir, template, big);
    if (SECTIONS.has('batch')) await batch(dir, template, small);
    const out = one('out', '');
    if (out) await fs.writeFile(out, `${JSON.stringify(results, null, 2)}\n`);
} finally {
    await fs.rm(dir, { recursive: true, force: true });
}
