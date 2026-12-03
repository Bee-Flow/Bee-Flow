'use strict';
/**
 * The real office suite for the opt-in workbook tests (./libreoffice.test.js, ./formulaSuite.test.js): where
 * LibreOffice is (OFFICE_TEST_SOFFICE, else soffice or libreoffice on the PATH), a skip reason when it is not
 * there (or when the test also needs OOXML_OFFICE_SUITE_TEST=1), and a workbook loaded and saved by it in a work
 * folder of its own that is removed after the file's tests.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function findSoffice() {
    const named = process.env.OFFICE_TEST_SOFFICE;
    if (named) return fs.existsSync(named) ? named : null;
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
        for (const name of ['soffice', 'libreoffice']) {
            const candidate = path.join(dir, name);
            if (dir && fs.existsSync(candidate)) return candidate;
        }
    }
    return null;
}

/**
 * @param {{ prefix: string, optIn?: boolean }} options  `optIn`: also needs OOXML_OFFICE_SUITE_TEST=1
 * @returns {{ skip: string | false, throughLibreOffice(buffer: Buffer): Buffer }}
 */
function officeSuite({ prefix, optIn = false }) {
    const soffice = findSoffice();
    let skip = /** @type {string | false} */ (false);
    if (optIn && process.env.OOXML_OFFICE_SUITE_TEST !== '1') skip = 'opt-in: set OOXML_OFFICE_SUITE_TEST=1 and OFFICE_TEST_SOFFICE';
    else if (!soffice) skip = 'LibreOffice is not installed (set OFFICE_TEST_SOFFICE to run this test)';
    const work = skip ? '' : fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    let runs = 0;
    test.after(() => {
        if (work) fs.rmSync(work, { recursive: true, force: true });
    });
    /** The workbook as LibreOffice loads and saves it; fails when it cannot load it. */
    function throughLibreOffice(/** @type {Buffer} */ buffer) {
        runs += 1;
        const dir = path.join(work, `run${runs}`);
        fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
        const input = path.join(dir, 'in.xlsx');
        fs.writeFileSync(input, buffer);
        execFileSync(/** @type {string} */ (soffice), [`-env:UserInstallation=file://${path.join(work, 'profile')}`, '--headless', '--convert-to', 'xlsx', '--outdir', path.join(dir, 'out'), input], { timeout: 120_000, stdio: 'pipe' });
        const output = path.join(dir, 'out', 'in.xlsx');
        assert.ok(fs.existsSync(output), 'LibreOffice could not load the workbook');
        return fs.readFileSync(output);
    }
    return { skip, throughLibreOffice };
}

module.exports = { officeSuite };
