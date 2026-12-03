// Real conversions with LibreOffice. Opt-in: OFFICE_TEST_SOFFICE=<path to soffice> node --test office-render/src/soffice.real.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DECK_SLIDES, makeFixtures, pdfPageCount } from './fixtures.mjs';
import { bakeProfile } from './profile.mjs';
import { ConversionTimeoutError, createSofficeConverter } from './soffice.mjs';
import { createBatchConverter, pdfComplete } from './batch.mjs';

const soffice = process.env.OFFICE_TEST_SOFFICE || '';
const skip = soffice ? false : 'set OFFICE_TEST_SOFFICE to a soffice binary to run';

async function setup(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'office-render-real-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const template = path.join(dir, 'template');
    await bakeProfile(soffice, template);
    return { dir, template, files: await makeFixtures(soffice, path.join(dir, 'fixtures')) };
}

async function job(dir, file, name) {
    const jobDir = path.join(dir, name);
    await fs.mkdir(jobDir);
    const inputPath = path.join(jobDir, `input${path.extname(file)}`);
    await fs.copyFile(file, inputPath);
    return { jobDir, inputPath, format: path.extname(file).slice(1) };
}

test('a deck, a Word file and a workbook become PDFs; the hidden slide is left out', { skip, timeout: 300_000 }, async (t) => {
    const { dir, template, files } = await setup(t);
    const convert = createSofficeConverter({ soffice, profileTemplate: template, timeoutMs: 120_000, nice: 0 });
    for (const [name, file] of Object.entries(files)) {
        const pdf = await fs.readFile(await convert(await job(dir, file, name)));
        assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-', name);
        if (name === 'deck') assert.equal(pdfPageCount(pdf), DECK_SLIDES - 1, 'hidden slide exported');
        if (name === 'book') assert.equal(pdfPageCount(pdf), 3, 'one page per sheet');
        if (name === 'doc') assert.ok(pdfPageCount(pdf) > 10, 'a multi-page document');
    }
    const settings = await fs.readFile(path.join(template, 'user', 'registrymodifications.xcu'), 'utf8');
    assert.ok(settings.includes('DisableMacrosExecution'));
});

test('a conversion past the time-out is killed with its whole process group', { skip, timeout: 120_000 }, async (t) => {
    const { dir, template, files } = await setup(t);
    let pid = 0;
    const convert = createSofficeConverter({ soffice, profileTemplate: template, timeoutMs: 50, nice: 0, onSpawn: (p) => { pid = p; } });
    await assert.rejects(convert(await job(dir, files.doc, 'slow')), ConversionTimeoutError);
    assert.ok(pid > 0);
    // Killed processes stay as zombies until their new parent reaps them; give that a moment.
    const gone = () => { try { process.kill(-pid, 0); return false; } catch (err) { return err.code === 'ESRCH'; } };
    for (let i = 0; i < 30 && !gone(); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(gone(), 'a process of the group survived');
});

test('several files of one kind in one process: each PDF as it is done; a damaged file is handed back, the rest unharmed', { skip, timeout: 300_000 }, async (t) => {
    const { dir, template, files } = await setup(t);
    const damaged = path.join(dir, 'damaged.docx');
    await fs.writeFile(damaged, Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(4000, 7)]));
    const jobs = [await job(dir, files.doc, 'b0'), await job(dir, damaged, 'b1'), await job(dir, files.doc, 'b2')];
    let pid = 0;
    const convertMany = createBatchConverter({ soffice, profileTemplate: template, timeoutMs: 120_000, nice: 0, workDir: dir, onSpawn: (p) => { pid = p; } });
    const done = [];
    const left = await convertMany(jobs, (i, err, pdf) => done.push({ i, err, pdf }));
    assert.ok(pid > 0);
    assert.deepEqual(left, [1], 'only the damaged file needs a run of its own');
    assert.deepEqual(done.map((d) => [d.i, d.err]), [[0, null], [2, null]]);
    for (const d of done) {
        assert.ok(d.pdf.startsWith(jobs[d.i].jobDir), 'the PDF is moved into the job\'s own directory');
        assert.ok(await pdfComplete(d.pdf));
        assert.ok(pdfPageCount(await fs.readFile(d.pdf)) > 10);
    }
    assert.deepEqual((await fs.readdir(dir)).filter((n) => n.startsWith('office-batch-')), [], 'the batch directory is gone');
});

test('a batch that makes no progress within the time-out: the file it was on times out, the others are handed back', { skip, timeout: 120_000 }, async (t) => {
    const { dir, template, files } = await setup(t);
    const jobs = [await job(dir, files.doc, 's0'), await job(dir, files.doc, 's1'), await job(dir, files.doc, 's2')];
    const convertMany = createBatchConverter({ soffice, profileTemplate: template, timeoutMs: 50, nice: 0, workDir: dir, pollMs: 10 });
    const done = [];
    const left = await convertMany(jobs, (i, err) => done.push({ i, err }));
    assert.equal(done.length, 1);
    assert.equal(done[0].i, 0);
    assert.ok(done[0].err instanceof ConversionTimeoutError);
    assert.deepEqual(left, [1, 2]);
});
