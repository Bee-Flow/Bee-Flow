// @typecheck strict
'use strict';
/**
 * A real office suite (LibreOffice or Collabora Office, headless) for opt-in tests that check a
 * changed Office file loads where people open it. OPT-IN: only with OOXML_OFFICE_SUITE_TEST=1 and
 * a suite on this machine (soffice or libreoffice on the PATH, or the Collabora Office or
 * LibreOffice flatpak, or the soffice named by OFFICE_TEST_SOFFICE); otherwise `skip` holds the reason
 * and the tests are skipped.
 *
 *   const suite = officeSuite(test);          // registers before/after for its work folder
 *   test('…', { skip: suite.skip }, () => { const pdf = suite.convert(buffer, 'a.docx', 'pdf'); });
 *
 * `convert(buffer, name, filter)` saves the file as `name`, asks the suite to convert it with the
 * filter ("pdf", "docx:MS Word 2007 XML", "txt:Text (encoded):UTF8", ...) and answers the output,
 * or null when the suite could not load the file (a load error writes no output).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const FLATPAKS = [['com.collaboraoffice.Office', '/app/collaboraoffice/program/soffice'], ['org.libreoffice.LibreOffice', 'libreoffice']];

/** How to start the suite: [command, ...leading arguments] taking a work folder, or null. */
function findSuite() {
    for (const bin of [process.env.OFFICE_TEST_SOFFICE, 'soffice', 'libreoffice']) {
        if (!bin) continue;
        if (spawnSync(bin, ['--version'], { timeout: 30_000 }).status === 0) return () => [bin];
    }
    for (const [id, command] of FLATPAKS) {
        if (spawnSync('flatpak', ['info', id], { timeout: 30_000 }).status === 0) return (/** @type {string} */ dir) => ['flatpak', 'run', `--filesystem=${dir}`, `--command=${command}`, id];
    }
    return null;
}

/** @param {{ before: (fn: () => void) => void, after: (fn: () => void) => void }} test */
function officeSuite(test) {
    const suite = process.env.OOXML_OFFICE_SUITE_TEST === '1' ? findSuite() : null;
    /** @type {string | undefined} */
    let work;
    test.before(() => { if (suite) work = fs.mkdtempSync(path.join(os.tmpdir(), 'ooxml-suite-')); });
    test.after(() => { if (work) fs.rmSync(work, { recursive: true, force: true }); });

    /** @param {Buffer} buffer @param {string} name @param {string} filter @returns {Buffer | null} */
    function convert(buffer, name, filter) {
        if (!suite || !work) throw new Error('no office suite');
        const inDir = fs.mkdtempSync(path.join(work, 'in-'));
        const outDir = path.join(inDir, 'out');
        fs.writeFileSync(path.join(inDir, name), buffer);
        const [command, ...lead] = suite(work);
        const args = [...lead, '--headless', '--norestore', `-env:UserInstallation=file://${work}/profile`, '--convert-to', filter, '--outdir', outDir, path.join(inDir, name)];
        const colon = filter.indexOf(':');
        const ext = colon < 0 ? filter : filter.slice(0, colon);
        const target = path.join(outDir, `${name.slice(0, name.lastIndexOf('.'))}.${ext}`);
        for (let attempt = 0; attempt < 2 && !fs.existsSync(target); attempt += 1) spawnSync(command, args, { timeout: 180_000 });
        return fs.existsSync(target) ? fs.readFileSync(target) : null;
    }

    return { skip: suite ? false : 'set OOXML_OFFICE_SUITE_TEST=1 on a machine with LibreOffice or Collabora Office', convert };
}

module.exports = { officeSuite };
