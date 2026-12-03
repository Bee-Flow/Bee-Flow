// @ts-check
/**
 * One conversion with LibreOffice: a fresh office process per file, gone when the file is done.
 *
 *   convert({ jobDir, inputPath, format }) -> path of the PDF inside jobDir
 *
 * Nothing stays resident between conversions. The job directory gets a copy of the profile template, a temp
 * directory and an output directory; the caller deletes the whole job directory afterwards. The process runs:
 *   - in its own process group, so a time-out kills `soffice`, `oosplash` and `soffice.bin` together, and any
 *     process left behind after a normal exit is killed too;
 *   - under `nice` (OFFICE_RENDER_NICE), so a conversion never takes CPU from the rest of the machine first;
 *   - with an environment of its own (PATH, HOME and TMPDIR in the job directory, a locale): nothing from the
 *     wrapper's environment, its key included, reaches the office process.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { convertToArgument } from './formats.mjs';
import { userInstallationArg } from './profile.mjs';

export class ConversionTimeoutError extends Error {
    constructor(/** @type {number} */ ms) { super(`conversion timed out after ${ms} ms`); this.name = 'ConversionTimeoutError'; }
}

export class ConversionFailedError extends Error {
    constructor(/** @type {string} */ message) { super(message); this.name = 'ConversionFailedError'; }
}

/** Kill a whole process group; a group that is already gone is fine. @param {number | undefined} pid */
export function killGroup(pid) {
    if (!pid) return;
    try { process.kill(-pid, 'SIGKILL'); } catch (err) {
        if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ESRCH') throw err;
    }
}

/**
 * The command line of one conversion: one input, or several of the same kind (`inputPaths`, converted one after
 * the other by the same process, src/batch.mjs).
 * @param {{ soffice: string, nice: number, profileDir: string, outDir: string, inputPath?: string, inputPaths?: string[], format: string }} p
 * @returns {{ command: string, args: string[] }}
 */
export function conversionCommand({ soffice, nice, profileDir, outDir, inputPath, inputPaths, format }) {
    const office = [
        userInstallationArg(profileDir),
        '--headless', '--invisible', '--nologo', '--nodefault', '--nolockcheck', '--norestore', '--nofirststartwizard',
        '--convert-to', convertToArgument(format),
        '--outdir', outDir,
        ...(inputPaths ?? [/** @type {string} */ (inputPath)]),
    ];
    if (nice > 0) return { command: 'nice', args: ['-n', String(nice), soffice, ...office] };
    return { command: soffice, args: office };
}

/**
 * Start an office process in a group of its own, with an environment of its own (nothing of the wrapper's).
 * @param {string} command @param {string[]} args @param {string} home @param {string} tmpDir
 */
export function spawnOffice(command, args, home, tmpDir) {
    return spawn(command, args, {
        detached: true,
        stdio: 'ignore',
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, TMPDIR: tmpDir, LANG: 'C.UTF-8', SAL_USE_VCLPLUGIN: 'svp' },
    });
}

/**
 * @param {{ soffice: string, profileTemplate: string, timeoutMs: number, nice: number,
 *           onSpawn?: (pid: number) => void }} opts
 */
export function createSofficeConverter({ soffice, profileTemplate, timeoutMs, nice, onSpawn }) {
    /** @param {{ jobDir: string, inputPath: string, format: string }} job */
    return async function convert({ jobDir, inputPath, format }) {
        const profileDir = path.join(jobDir, 'profile');
        const outDir = path.join(jobDir, 'out');
        const tmpDir = path.join(jobDir, 'tmp');
        await fs.cp(profileTemplate, profileDir, { recursive: true });
        await fs.mkdir(outDir);
        await fs.mkdir(tmpDir);
        const { command, args } = conversionCommand({ soffice, nice, profileDir, outDir, inputPath, format });
        await new Promise((resolve, reject) => {
            const child = spawnOffice(command, args, jobDir, tmpDir);
            if (child.pid) onSpawn?.(child.pid);
            let timedOut = false;
            const timer = setTimeout(() => { timedOut = true; killGroup(child.pid); }, timeoutMs);
            child.on('error', (err) => { clearTimeout(timer); reject(new ConversionFailedError(`could not start the office process: ${err.message}`)); });
            child.on('exit', (code, signal) => {
                clearTimeout(timer);
                killGroup(child.pid);
                if (timedOut) reject(new ConversionTimeoutError(timeoutMs));
                else if (code !== 0) reject(new ConversionFailedError(`the office process ended with ${code ?? signal}`));
                else resolve(undefined);
            });
        });
        const pdf = path.join(outDir, `${path.basename(inputPath, path.extname(inputPath))}.pdf`);
        try {
            await fs.access(pdf);
        } catch {
            throw new ConversionFailedError('the office process wrote no PDF (a damaged or password-protected file)');
        }
        return pdf;
    };
}
