// @ts-check
/**
 * Process measurements for the benchmarks, read from /proc (Linux only): resident memory of a process group or
 * of a whole process tree, and the CPU time a process and its waited-for children used.
 */

import fs from 'node:fs/promises';

const MB = 1024 * 1024;

/** Every process as { pid, ppid, pgid }. */
async function processTable() {
    const rows = [];
    for (const entry of await fs.readdir('/proc').catch(() => [])) {
        const pid = Number(entry);
        if (!Number.isInteger(pid)) continue;
        const stat = await fs.readFile(`/proc/${entry}/stat`, 'utf8').catch(() => '');
        if (!stat) continue;
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        rows.push({ pid, ppid: Number(fields[1]), pgid: Number(fields[2]) });
    }
    return rows;
}

/** VmRSS of one process in kB (0 when it is gone). @param {number} pid */
export async function rssKb(pid) {
    const status = await fs.readFile(`/proc/${pid}/status`, 'utf8').catch(() => '');
    const line = status.split('\n').find((l) => l.startsWith('VmRSS:'));
    return line ? Number.parseInt(line.slice(6).trim(), 10) : 0;
}

/** Proportional set size of one process in kB: shared pages divided over the processes that share them (0 when it is gone). @param {number} pid */
export async function pssKb(pid) {
    const rollup = await fs.readFile(`/proc/${pid}/smaps_rollup`, 'utf8').catch(() => '');
    const line = rollup.split('\n').find((l) => l.startsWith('Pss:'));
    return line ? Number.parseInt(line.slice(4).trim(), 10) : 0;
}

/** Resident memory (kB) of every process in group `pgid`, summed. @param {number} pgid */
export async function groupRssKb(pgid) {
    let total = 0;
    for (const p of await processTable()) if (p.pgid === pgid) total += await rssKb(p.pid);
    return total;
}

/**
 * Memory (kB) of `root` and all its descendants: summed RSS (shared pages counted once per process) and summed
 * PSS (shared pages divided, close to what a container's memory limit is charged), and how many processes.
 * @param {number} root
 */
export async function treeMemory(root) {
    const table = await processTable();
    const children = new Map();
    for (const p of table) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid]);
    let rss = 0;
    let pss = 0;
    let processes = 0;
    const stack = [root];
    while (stack.length) {
        const pid = /** @type {number} */ (stack.pop());
        rss += await rssKb(pid);
        pss += await pssKb(pid);
        processes += 1;
        stack.push(...(children.get(pid) ?? []));
    }
    return { rss, pss, processes };
}

/**
 * Sample a measure every `everyMs` until stopped; resolves to the peak.
 * @param {() => Promise<number>} measure
 * @param {number} [everyMs]
 */
export function peakSampler(measure, everyMs = 20) {
    let peak = 0;
    let running = true;
    const loop = (async () => {
        while (running) {
            peak = Math.max(peak, await measure());
            await new Promise((resolve) => setTimeout(resolve, everyMs));
        }
        return peak;
    })();
    return { stop: () => { running = false; return loop; } };
}

/** Peak memory of a process group that is not known yet: call onSpawn with its id once it starts. */
export function groupSampler() {
    let pgid = 0;
    const s = peakSampler(() => (pgid ? groupRssKb(pgid) : Promise.resolve(0)));
    return { onSpawn: (/** @type {number} */ p) => { pgid = p; }, stop: s.stop };
}

/**
 * CPU seconds used by `pid` itself plus its children that have ended and been waited for (utime, stime,
 * cutime, cstime of /proc/<pid>/stat).
 * @param {number} pid
 */
export async function cpuSeconds(pid) {
    const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
    if (!stat) return 0;
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ticks = Number(fields[11]) + Number(fields[12]) + Number(fields[13]) + Number(fields[14]);
    return ticks / 100;
}

export const toMb = (/** @type {number} */ kb) => kb / 1024;
export { MB };
