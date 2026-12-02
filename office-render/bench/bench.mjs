// @ts-check
/**
 * Benchmark of the converter against a real LibreOffice: run by hand, never in CI.
 *
 *   OFFICE_TEST_SOFFICE=/usr/bin/soffice node office-render/bench/bench.mjs [runs per file, default 3]
 *
 * Prints, per file (a 10-slide deck with one hidden slide, a Word file of about fifty pages, a workbook of three
 * sheets): the wall time of each conversion (every one is a cold office start, there is no resident process),
 * the peak memory of its process group, the PDF size and page count. Then LibreOffice's own default for hidden
 * slides (a plain `--convert-to pdf`), and the memory of the idle wrapper and of the wrapper after a conversion
 * over HTTP.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeProfile, userInstallationArg } from '../src/profile.mjs';
import { createSofficeConverter } from '../src/soffice.mjs';
import { makeFixtures, pdfPageCount, runSoffice } from '../src/fixtures.mjs';

const soffice = process.env.OFFICE_TEST_SOFFICE || '';
if (!soffice) {
    process.stderr.write('Set OFFICE_TEST_SOFFICE to a soffice binary.\n');
    process.exit(2);
}
const RUNS = Number(process.argv[2] || 3);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MB = 1024 * 1024;

/** Resident memory (kB) of every process in group `pgid`, summed. */
async function groupRssKb(/** @type {number} */ pgid) {
    let total = 0;
    for (const entry of await fs.readdir('/proc').catch(() => [])) {
        if (!/^\d+$/.test(entry)) continue;
        const stat = await fs.readFile(`/proc/${entry}/stat`, 'utf8').catch(() => '');
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        if (Number(fields[2]) !== pgid) continue;
        const status = await fs.readFile(`/proc/${entry}/status`, 'utf8').catch(() => '');
        const line = status.split('\n').find((l) => l.startsWith('VmRSS:'));
        if (line) total += Number.parseInt(line.slice(6).trim(), 10);
    }
    return total;
}

/** Sample a process group's memory every 20 ms until stopped; resolves to the peak in kB. */
function sampler() {
    let pgid = 0;
    let peak = 0;
    let running = true;
    const loop = (async () => {
        while (running) {
            if (pgid) peak = Math.max(peak, await groupRssKb(pgid));
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return peak;
    })();
    return { onSpawn: (/** @type {number} */ p) => { pgid = p; }, stop: () => { running = false; return loop; } };
}

const median = (/** @type {number[]} */ xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function convertFiles(/** @type {string} */ dir, /** @type {string} */ template, /** @type {Record<string, string>} */ files) {
    for (const [name, file] of Object.entries(files)) {
        const times = [];
        const peaks = [];
        let pdf = Buffer.alloc(0);
        for (let i = 0; i < RUNS; i++) {
            const jobDir = await fs.mkdtemp(path.join(dir, `job-${name}-`));
            const inputPath = path.join(jobDir, `input${path.extname(file)}`);
            await fs.copyFile(file, inputPath);
            const s = sampler();
            const convert = createSofficeConverter({ soffice, profileTemplate: template, timeoutMs: 300_000, nice: 0, onSpawn: s.onSpawn });
            const t0 = performance.now();
            const out = await convert({ jobDir, inputPath, format: path.extname(file).slice(1) });
            times.push(performance.now() - t0);
            peaks.push(await s.stop());
            pdf = await fs.readFile(out);
            await fs.rm(jobDir, { recursive: true, force: true });
        }
        const input = (await fs.stat(file)).size;
        console.log(`${name.padEnd(5)} in ${(input / 1024).toFixed(0)} KB -> PDF ${(pdf.length / 1024).toFixed(0)} KB, ${pdfPageCount(pdf)} pages | `
            + `wall ms ${times.map((t) => t.toFixed(0)).join(' / ')} (median ${median(times).toFixed(0)}) | peak RSS MB ${peaks.map((p) => (p / 1024).toFixed(0)).join(' / ')}`);
    }
}

async function defaultHiddenSlides(/** @type {string} */ dir, /** @type {string} */ deck) {
    const out = path.join(dir, 'plain');
    await runSoffice(soffice, [userInstallationArg(path.join(dir, 'plain-profile')), '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', out, deck], dir);
    const pages = pdfPageCount(await fs.readFile(path.join(out, `${path.basename(deck, '.pptx')}.pdf`)));
    console.log(`LibreOffice default (plain --convert-to pdf): 10 slides, 1 hidden -> ${pages} pages (${pages === 9 ? 'hidden slides are NOT exported by default' : 'hidden slides ARE exported by default'})`);
}

const freePort = () => new Promise((resolve) => {
    const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = /** @type {import('node:net').AddressInfo} */ (s.address()); s.close(() => resolve(port)); });
});

const rssKb = async (/** @type {number} */ pid) => {
    const status = await fs.readFile(`/proc/${pid}/status`, 'utf8');
    return Number.parseInt((status.split('\n').find((l) => l.startsWith('VmRSS:')) ?? 'VmRSS: 0').slice(6).trim(), 10);
};

async function wrapperMemory(/** @type {string} */ dir, /** @type {string} */ template, /** @type {string} */ deck) {
    const port = await freePort();
    const child = spawn(process.execPath, [path.join(HERE, '..', 'src', 'main.mjs')], {
        env: { ...process.env, OFFICE_RENDER_PORT: String(port), OFFICE_RENDER_SOFFICE: soffice, OFFICE_RENDER_PROFILE_TEMPLATE: template, OFFICE_RENDER_WORK_DIR: dir },
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    try {
        await new Promise((resolve) => child.stdout.on('data', (d) => { if (String(d).includes('"listening"')) resolve(undefined); }));
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const idle = await rssKb(/** @type {number} */ (child.pid));
        const t0 = performance.now();
        const res = await fetch(`http://127.0.0.1:${port}/convert?format=pptx`, { method: 'POST', body: await fs.readFile(deck) });
        const bytes = (await res.arrayBuffer()).byteLength;
        const http_ms = performance.now() - t0;
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const after = await rssKb(/** @type {number} */ (child.pid));
        console.log(`wrapper: idle RSS ${(idle / 1024).toFixed(1)} MB; deck over HTTP ${res.status} in ${http_ms.toFixed(0)} ms (${(bytes / 1024).toFixed(0)} KB); RSS 2 s later ${(after / 1024).toFixed(1)} MB`);
    } finally {
        child.kill('SIGTERM');
    }
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'office-render-bench-'));
try {
    console.log(`soffice: ${soffice}\nmachine: ${os.cpus()[0]?.model ?? '?'} x${os.cpus().length}, ${(os.totalmem() / MB / 1024).toFixed(0)} GB\nruns per file: ${RUNS}`);
    const template = path.join(dir, 'template');
    const t0 = performance.now();
    await bakeProfile(soffice, template);
    console.log(`profile template baked in ${(performance.now() - t0).toFixed(0)} ms`);
    const files = await makeFixtures(soffice, path.join(dir, 'fixtures'));
    await convertFiles(dir, template, files);
    await defaultHiddenSlides(dir, files.deck);
    await wrapperMemory(dir, template, files.deck);
} finally {
    await fs.rm(dir, { recursive: true, force: true });
}
