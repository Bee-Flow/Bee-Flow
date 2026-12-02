// Real conversions with LibreOffice. Opt-in: OFFICE_TEST_SOFFICE=<path to soffice> node --test office-render/src/soffice.real.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DECK_SLIDES, makeFixtures, pdfPageCount } from './fixtures.mjs';
import { bakeProfile } from './profile.mjs';
import { ConversionTimeoutError, createSofficeConverter } from './soffice.mjs';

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
