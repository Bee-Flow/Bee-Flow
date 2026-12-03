// The HTTP wrapper with an injected converter: no LibreOffice needed. Run: node --test office-render/src/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { batchGroupOf, conversionExecutor, createApp, authorised } from './app.mjs';
import { readConfig } from './config.mjs';
import { createLimiter } from './limiter.mjs';
import { ConversionFailedError, ConversionTimeoutError } from './soffice.mjs';

const quiet = { info() {}, warn() {} };

/** A wrapper on a free port with a fake converter; returns its base URL and the work directory. */
async function start(t, { converter, batchConverter, env = {} } = {}) {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'office-render-test-'));
    t.after(() => fs.rm(workDir, { recursive: true, force: true }));
    const config = readConfig({ OFFICE_RENDER_WORK_DIR: workDir, ...env }, () => {}, () => ({ cpus: 2, memoryBytes: 1024 ** 3 }));
    const fake = converter ?? (async ({ jobDir, inputPath }) => {
        const out = path.join(jobDir, 'out.pdf');
        await fs.writeFile(out, Buffer.concat([Buffer.from('%PDF-1.7\n'), await fs.readFile(inputPath)]));
        return out;
    });
    const limiter = createLimiter({ ...config, execute: conversionExecutor({ converter: fake, batchConverter }) });
    const server = http.createServer(createApp({ config, limiter, version: '1.1-lo-test', log: quiet }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    return { base: `http://127.0.0.1:${server.address().port}`, workDir };
}

const post = (base, query, body, headers = {}) => fetch(`${base}/convert${query}`, { method: 'POST', body, headers });

test('health answers with the version and the load', async (t) => {
    const { base } = await start(t);
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok', version: '1.1-lo-test', active: 0, queued: 0, concurrency: 2, intake: 8 });
});

test('a file comes back as a PDF, and its job directory is gone afterwards', async (t) => {
    const { base, workDir } = await start(t);
    const res = await post(base, '?format=docx', Buffer.from('word bytes'));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.equal(res.headers.get('x-converter-version'), '1.1-lo-test');
    assert.equal(Buffer.from(await res.arrayBuffer()).toString(), '%PDF-1.7\nword bytes');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(await fs.readdir(workDir), []);
});

test('the format may come in a header, with a dot and in capitals', async (t) => {
    const { base } = await start(t);
    const res = await post(base, '', Buffer.from('x'), { 'X-Office-Format': '.PPTX' });
    assert.equal(res.status, 200);
});

test('a format it does not convert is 415, and the converter never runs', async (t) => {
    let ran = false;
    const { base } = await start(t, { converter: async () => { ran = true; return ''; } });
    for (const q of ['?format=exe', '?format=pdf', '']) assert.equal((await post(base, q, Buffer.from('x'))).status, 415);
    assert.equal(ran, false);
});

test('with a key configured, a request without it or with another one is 401', async (t) => {
    const { base } = await start(t, { env: { OFFICE_RENDER_API_KEY: 'k-1' } });
    assert.equal((await post(base, '?format=docx', Buffer.from('x'))).status, 401);
    assert.equal((await post(base, '?format=docx', Buffer.from('x'), { Authorization: 'Bearer k-2' })).status, 401);
    assert.equal((await post(base, '?format=docx', Buffer.from('x'), { Authorization: 'Bearer k-1' })).status, 200);
    assert.equal(authorised('', undefined), true);
});

test('a file over the input cap is 413, by its declared length and by what actually arrives', async (t) => {
    const { base, workDir } = await start(t, { env: { OFFICE_RENDER_MAX_INPUT_BYTES: '10' } });
    assert.equal((await post(base, '?format=xlsx', Buffer.alloc(11))).status, 413);
    const chunked = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(6)); c.enqueue(new Uint8Array(6)); c.close(); } });
    const res = await fetch(`${base}/convert?format=xlsx`, { method: 'POST', body: chunked, duplex: 'half' });
    assert.equal(res.status, 413);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(await fs.readdir(workDir), []);
});

test('with every slot and queue place taken the next file is 429 with Retry-After', async (t) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const { base } = await start(t, {
        env: { OFFICE_RENDER_CONCURRENCY: '1', OFFICE_RENDER_QUEUE_MAX: '0' },
        converter: async ({ jobDir }) => { await gate; const out = path.join(jobDir, 'o.pdf'); await fs.writeFile(out, '%PDF-1.7'); return out; },
    });
    const first = post(base, '?format=docx', Buffer.from('a'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await post(base, '?format=docx', Buffer.from('b'));
    assert.equal(second.status, 429);
    assert.equal(second.headers.get('retry-after'), '2');
    release();
    assert.equal((await first).status, 200);
});

test('output that is not a PDF, or larger than the output cap, is 422', async (t) => {
    const notPdf = await start(t, { converter: async ({ jobDir }) => { const o = path.join(jobDir, 'o.pdf'); await fs.writeFile(o, '<html>'); return o; } });
    assert.equal((await post(notPdf.base, '?format=docx', Buffer.from('x'))).status, 422);
    const big = await start(t, { env: { OFFICE_RENDER_MAX_OUTPUT_BYTES: '8' } });
    assert.equal((await post(big.base, '?format=docx', Buffer.from('longer than eight'))).status, 422);
});

test('a conversion that fails is 422 and one that times out is 504', async (t) => {
    const failing = await start(t, { converter: async () => { throw new ConversionFailedError('damaged'); } });
    assert.equal((await post(failing.base, '?format=odt', Buffer.from('x'))).status, 422);
    const slow = await start(t, { converter: async () => { throw new ConversionTimeoutError(60000); } });
    assert.equal((await post(slow.base, '?format=odt', Buffer.from('x'))).status, 504);
});

test('other paths and methods are refused', async (t) => {
    const { base } = await start(t);
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal((await fetch(`${base}/convert`)).status, 405);
    assert.equal((await fetch(`${base}/health`, { method: 'POST' })).status, 405);
});

test('a request marked interactive is converted before the background ones that wait', async (t) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const order = [];
    const { base } = await start(t, {
        env: { OFFICE_RENDER_CONCURRENCY: '1' },
        converter: async ({ jobDir, inputPath }) => {
            const name = (await fs.readFile(inputPath, 'utf8'));
            if (name === 'first') await gate;
            order.push(name);
            const out = path.join(jobDir, 'o.pdf');
            await fs.writeFile(out, '%PDF-1.7');
            return out;
        },
    });
    const health = async () => (await (await fetch(`${base}/health`)).json());
    const until = async (ok) => { while (!ok(await health())) await new Promise((resolve) => setTimeout(resolve, 5)); };
    const first = post(base, '?format=docx', Buffer.from('first'), { 'X-Office-Priority': 'background' });
    await until((h) => h.active === 1);
    const ahead = post(base, '?format=docx', Buffer.from('ahead'), { 'X-Office-Priority': 'background' });
    await until((h) => h.queued === 1);
    const person = post(base, '?format=docx', Buffer.from('person'), { 'X-Office-Priority': 'interactive' });
    await until((h) => h.queued === 2);
    release();
    assert.deepEqual((await Promise.all([first, ahead, person])).map((r) => r.status), [200, 200, 200]);
    assert.deepEqual(order, ['first', 'person', 'ahead']);
});

test('files of one kind that wait together go to the batch converter together; what it hands back is converted alone', async (t) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const batches = [];
    const alone = [];
    const pdfOf = async (jobDir, inputPath) => {
        const out = path.join(jobDir, 'o.pdf');
        await fs.writeFile(out, `%PDF-1.7 ${await fs.readFile(inputPath, 'utf8')}`);
        return out;
    };
    const { base } = await start(t, {
        env: { OFFICE_RENDER_CONCURRENCY: '1', OFFICE_RENDER_BATCH_MAX: '8' },
        converter: async ({ jobDir, inputPath }) => {
            const name = await fs.readFile(inputPath, 'utf8');
            if (name === 'first') await gate;
            alone.push(name);
            return pdfOf(jobDir, inputPath);
        },
        batchConverter: async (jobs, done) => {
            const names = await Promise.all(jobs.map((j) => fs.readFile(j.inputPath, 'utf8')));
            batches.push(names);
            await Promise.all(jobs.map(async (j, i) => { if (names[i] !== 'bad') done(i, null, await pdfOf(j.jobDir, j.inputPath)); }));
            return names.flatMap((n, i) => (n === 'bad' ? [i] : []));
        },
    });
    const health = async () => (await (await fetch(`${base}/health`)).json());
    const until = async (ok) => { while (!ok(await health())) await new Promise((resolve) => setTimeout(resolve, 5)); };
    const first = post(base, '?format=docx', Buffer.from('first'));
    await until((h) => h.active === 1);
    const rest = ['w1', 'deck', 'bad', 'w2'].map((name) => post(base, `?format=${name === 'deck' ? 'pptx' : 'docx'}`, Buffer.from(name)));
    await until((h) => h.queued === 4);
    release();
    const answers = await Promise.all([first, ...rest]);
    assert.deepEqual(answers.map((r) => r.status), [200, 200, 200, 200, 200]);
    assert.equal(Buffer.from(await answers[3].arrayBuffer()).toString(), '%PDF-1.7 bad');
    assert.deepEqual(batches, [['w1', 'bad', 'w2']], 'the Word files together, the deck in its own slot');
    assert.deepEqual(alone, ['first', 'bad', 'deck']);
});

test('health: the requests it wants in flight fill its slots and batches, never more than its queue holds', async (t) => {
    const intake = async (env) => (await (await fetch(`${(await start(t, { env })).base}/health`)).json()).intake;
    assert.equal(await intake({ OFFICE_RENDER_CONCURRENCY: '2', OFFICE_RENDER_BATCH_MAX: '1' }), 2, 'without batches nothing should wait here');
    assert.equal(await intake({ OFFICE_RENDER_CONCURRENCY: '2', OFFICE_RENDER_BATCH_MAX: '3' }), 6);
    assert.equal(await intake({ OFFICE_RENDER_CONCURRENCY: '2', OFFICE_RENDER_BATCH_MAX: '8', OFFICE_RENDER_QUEUE_MAX: '4' }), 4);
    assert.equal(await intake({ OFFICE_RENDER_CONCURRENCY: '2', OFFICE_RENDER_BATCH_MAX: '8', OFFICE_RENDER_QUEUE_MAX: '8' }), 8, 'the defaults');
});

test('batches: Word files with Word files, decks with decks; spreadsheets, large files and unknown sizes alone', () => {
    assert.equal(batchGroupOf('docx', 10_000), 'writer');
    assert.equal(batchGroupOf('odp', 10_000), 'impress');
    assert.equal(batchGroupOf('xlsx', 10_000), '');
    assert.equal(batchGroupOf('docx', 6 * 1024 * 1024), '');
    assert.equal(batchGroupOf('docx', Number.NaN), '');
});
