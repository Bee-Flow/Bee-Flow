// @ts-check
/**
 * Several files of one kind (all Word files or all presentations; app.mjs batchGroupOf) in ONE office process, which ends
 * when the last of them is written, like a single conversion. Starting LibreOffice is most of the time a small
 * file takes (measured: a two-page Word file 0.4 s on its own, under 0.1 s more as the next file in the same
 * process), so files that wait together are converted together.
 *
 *   convertMany(jobs, done) -> indices of the jobs that still need a conversion of their own
 *     jobs  [{ jobDir, inputPath, format }]: each job's own directory and input, as for a single conversion
 *     done(i, err, pdfPath)  called once for every job that is finished here, as soon as its PDF is complete
 *                            (it ends with %%EOF), with the PDF moved into the job's own directory
 *
 * One file must never cost the others their conversion:
 *   - a file that LibreOffice cannot open, or that ends the process (a crash), leaves no PDF: it and every file
 *     not yet written are handed back for a conversion of their own (src/soffice.mjs), with its own errors;
 *   - every file gets OFFICE_RENDER_TIMEOUT_MS: when no file is finished for that long, the process group is
 *     killed, the file it was working on fails with a time-out, and the files after it are handed back.
 * The batch has a directory of its own (a copy of the profile template, the inputs linked under neutral names,
 * the output), deleted afterwards.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { ConversionFailedError, ConversionTimeoutError, conversionCommand, killGroup, spawnOffice } from './soffice.mjs';

/** True when the PDF at `file` is complete: its last bytes are %%EOF (and line ends). @param {string} file */
export async function pdfComplete(file) {
    let handle;
    try {
        handle = await fs.open(file, 'r');
        const { size } = await handle.stat();
        if (size < 16) return false;
        const tail = Buffer.alloc(Math.min(64, size));
        await handle.read(tail, 0, tail.length, size - tail.length);
        return tail.toString('latin1').trimEnd().endsWith('%%EOF');
    } catch {
        return false;
    } finally {
        await handle?.close();
    }
}

/** Link `from` to `to`, or copy it where a link is not possible. @param {string} from @param {string} to */
async function linkOrCopy(from, to) {
    try { await fs.link(from, to); } catch { await fs.copyFile(from, to); }
}

/**
 * @param {{ soffice: string, profileTemplate: string, timeoutMs: number, nice: number, workDir: string,
 *           pollMs?: number, onSpawn?: (pid: number) => void }} opts
 */
export function createBatchConverter({ soffice, profileTemplate, timeoutMs, nice, workDir, pollMs = 50, onSpawn }) {
    /**
     * @param {Array<{ jobDir: string, inputPath: string, format: string }>} jobs
     * @param {(i: number, err: Error | null, pdf?: string) => void} done
     * @returns {Promise<number[]>}
     */
    return async function convertMany(jobs, done) {
        const format = jobs[0]?.format ?? '';
        const batchDir = await fs.mkdtemp(path.join(workDir, 'office-batch-'));
        try {
            const profileDir = path.join(batchDir, 'profile');
            const inDir = path.join(batchDir, 'in');
            const outDir = path.join(batchDir, 'out');
            const tmpDir = path.join(batchDir, 'tmp');
            await fs.cp(profileTemplate, profileDir, { recursive: true });
            await Promise.all([fs.mkdir(inDir), fs.mkdir(outDir), fs.mkdir(tmpDir)]);
            const inputPaths = await Promise.all(jobs.map(async (job, i) => {
                const named = path.join(inDir, `job${i}.${format}`);
                await linkOrCopy(job.inputPath, named);
                return named;
            }));
            const settled = new Set();
            let lastProgress = Date.now();

            /** Hand every finished PDF to its job. */
            async function collect() {
                for (let i = 0; i < jobs.length; i++) {
                    if (settled.has(i)) continue;
                    const out = path.join(outDir, `job${i}.pdf`);
                    if (!(await pdfComplete(out))) continue;
                    const pdf = path.join(jobs[i].jobDir, 'output.pdf');
                    settled.add(i);
                    lastProgress = Date.now();
                    try {
                        await fs.rename(out, pdf);
                        done(i, null, pdf);
                    } catch (err) {
                        done(i, new ConversionFailedError(`the PDF could not be moved: ${/** @type {Error} */ (err).message}`));
                    }
                }
            }

            const { command, args } = conversionCommand({ soffice, nice, profileDir, outDir, inputPaths, format });
            const timedOut = await new Promise((resolve) => {
                const child = spawnOffice(command, args, batchDir, tmpDir);
                if (child.pid) onSpawn?.(child.pid);
                let stalled = false;
                let polling = Promise.resolve();
                const timer = setInterval(() => {
                    polling = polling.then(async () => {
                        await collect();
                        if (Date.now() - lastProgress > timeoutMs && !stalled) { stalled = true; killGroup(child.pid); }
                    });
                }, pollMs);
                const finish = () => { clearInterval(timer); killGroup(child.pid); polling.then(() => resolve(stalled)); };
                child.on('error', finish);
                child.on('exit', finish);
            });
            await collect();
            const left = jobs.map((_, i) => i).filter((i) => !settled.has(i));
            if (timedOut && left.length) {
                done(/** @type {number} */ (left[0]), new ConversionTimeoutError(timeoutMs));
                return left.slice(1);
            }
            return left;
        } finally {
            await fs.rm(batchDir, { recursive: true, force: true }).catch(() => {});
        }
    };
}
