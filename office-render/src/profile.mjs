// @ts-check
/**
 * The LibreOffice user profile every conversion starts from.
 *
 * The template is made once (at image build: `node src/profile.mjs <dir>`): LibreOffice initialises a profile in
 * <dir> and stops, then the settings below are added to its registrymodifications.xcu. Each conversion copies the
 * template to its own job directory and deletes it afterwards, so no state carries from one file to the next and
 * two conversions never share a profile.
 *
 * The settings, for files nobody trusts:
 *   - macros never run (DisableMacrosExecution; MacroSecurityLevel 3 as the fallback);
 *   - active content (OLE objects, embedded applets) is not run (DisableActiveContent);
 *   - links to other files or addresses are never followed or updated: BlockUntrustedRefererLinks for linked
 *     images and documents, and the Writer and Calc link update modes set to "never";
 *   - no Java: the image carries no Java runtime, and the profile asks for none.
 * The container adds what a profile cannot: no network route out, a read-only root, no capabilities.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * @param {string} componentPath e.g. /org.openoffice.Office.Common/Security/Scripting
 * @param {string} name
 * @param {string} value
 */
const item = (componentPath, name, value) =>
    `<item oor:path="${componentPath}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`;

/** The hardening items, one per line. Writer: 2 = never update links; Calc: 1 = never. */
export const HARDENING_ITEMS = Object.freeze([
    item('/org.openoffice.Office.Common/Security/Scripting', 'DisableMacrosExecution', 'true'),
    item('/org.openoffice.Office.Common/Security/Scripting', 'MacroSecurityLevel', '3'),
    item('/org.openoffice.Office.Common/Security/Scripting', 'DisableActiveContent', 'true'),
    item('/org.openoffice.Office.Common/Security/Scripting', 'BlockUntrustedRefererLinks', 'true'),
    item('/org.openoffice.Office.Writer/Content/Update', 'Link', '2'),
    item('/org.openoffice.Office.Calc/Content/Update', 'Link', '1'),
    item('/org.openoffice.Office.Common/Misc', 'UseOpenCL', 'false'),
]);

const XCU_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n';
const XCU_TAIL = '</oor:items>\n';

/**
 * registrymodifications.xcu with the hardening items: added before the closing tag of what LibreOffice wrote,
 * or as a file of their own when it wrote none.
 * @param {string} existing the file LibreOffice wrote, or ''
 */
export function withHardening(existing) {
    const lines = `${HARDENING_ITEMS.join('\n')}\n`;
    const end = existing.lastIndexOf('</oor:items>');
    if (end < 0) return XCU_HEAD + lines + XCU_TAIL;
    return existing.slice(0, end) + lines + existing.slice(end);
}

/** The `-env:UserInstallation=` argument for a profile directory. @param {string} dir */
export const userInstallationArg = (dir) => `-env:UserInstallation=${pathToFileURL(dir).href}`;

/**
 * Initialise a profile in `dir` with LibreOffice and add the hardening. Starts one office process, which stops
 * by itself after initialisation.
 * @param {string} soffice
 * @param {string} dir
 * @param {{ timeoutMs?: number }} [opts]
 */
export async function bakeProfile(soffice, dir, { timeoutMs = 120_000 } = {}) {
    await fs.mkdir(dir, { recursive: true });
    await new Promise((resolve, reject) => {
        const child = spawn(soffice, [userInstallationArg(dir), '--headless', '--norestore', '--nologo', '--terminate_after_init'], {
            stdio: 'ignore',
            env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dir, LANG: 'C.UTF-8' },
        });
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('profile initialisation timed out')); }, timeoutMs);
        child.on('error', (err) => { clearTimeout(timer); reject(err); });
        child.on('exit', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve(undefined); else reject(new Error(`profile initialisation exited with ${code}`));
        });
    });
    const file = path.join(dir, 'user', 'registrymodifications.xcu');
    await fs.mkdir(path.dirname(file), { recursive: true });
    const existing = await fs.readFile(file, 'utf8').catch(() => '');
    await fs.writeFile(file, withHardening(existing));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const dir = process.argv[2];
    if (!dir) {
        process.stderr.write('usage: node src/profile.mjs <profile directory>\n');
        process.exit(2);
    }
    await bakeProfile(process.env.OFFICE_RENDER_SOFFICE || 'soffice', path.resolve(dir));
    process.stdout.write(`profile template ready in ${dir}\n`);
}
