// @ts-check
/**
 * Real conversions inside the image, the way the service runs them: `node src/selfTest.mjs`.
 *
 * Makes a 10-slide deck (one slide hidden), a Word file of about fifty pages and a workbook of three sheets
 * (src/fixtures.mjs), converts each with the baked profile, and checks that a PDF with the expected pages comes
 * out: the hidden slide left out, one page per sheet. Prints the time of each conversion. CI runs it on the
 * freshly built image with no network, a read-only root, a tmpfs /tmp and no capabilities (the settings of the
 * compose files), so an image that cannot convert under those settings never ships. Exits 1 on failure.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { readConfig } from './config.mjs';
import { DECK_SLIDES, makeFixtures, pdfPageCount } from './fixtures.mjs';
import { createSofficeConverter } from './soffice.mjs';
import { converterVersion } from './version.mjs';

const config = readConfig();
const workDir = await fs.mkdtemp(path.join(config.workDir, 'office-selftest-'));
try {
    const files = await makeFixtures(config.soffice, path.join(workDir, 'fixtures'));
    const convert = createSofficeConverter({ soffice: config.soffice, profileTemplate: config.profileTemplate, timeoutMs: config.timeoutMs, nice: config.nice });
    /** @type {Record<string, (pages: number) => boolean>} */
    const expected = { deck: (p) => p === DECK_SLIDES - 1, doc: (p) => p > 10, book: (p) => p === 3 };
    for (const [name, file] of Object.entries(files)) {
        const jobDir = await fs.mkdtemp(path.join(workDir, `job-${name}-`));
        const inputPath = path.join(jobDir, `input${path.extname(file)}`);
        await fs.copyFile(file, inputPath);
        const started = Date.now();
        const pdf = await fs.readFile(await convert({ jobDir, inputPath, format: path.extname(file).slice(1) }));
        const ms = Date.now() - started;
        if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error(`${name}: the output is not a PDF`);
        const pages = pdfPageCount(pdf);
        if (!expected[name](pages)) throw new Error(`${name}: ${pages} pages is not what this file should give`);
        process.stdout.write(`${name}: ${pages} pages, ${pdf.length} bytes, ${ms} ms\n`);
    }
    process.stdout.write(`self-test passed (converter ${await converterVersion(config.soffice)})\n`);
} catch (err) {
    process.stderr.write(`self-test failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
} finally {
    await fs.rm(workDir, { recursive: true, force: true });
}
