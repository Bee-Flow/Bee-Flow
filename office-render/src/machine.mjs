// @ts-check
/**
 * What the container may use, for the default number of conversions at once.
 *
 *   readMachine()  -> { cpus, memoryBytes }
 *     cpus         the CPU quota of the container's cgroup (cpu.max, or cfs_quota_us / cfs_period_us on cgroup
 *                  v1) when one is set, else the CPUs this process may run on (os.availableParallelism, which
 *                  follows a cpuset or taskset); never below 1
 *     memoryBytes  the cgroup memory limit (memory.max, or memory.limit_in_bytes on v1) when one is set, else
 *                  the machine's memory
 *   deriveConcurrency({ cpus, memoryBytes, jobMemoryBytes, cap })
 *     max(1, min(cap, floor(cpus), floor((memoryBytes - wrapper reserve) / jobMemoryBytes))): one conversion
 *     per whole CPU, no more than the memory holds at jobMemoryBytes each, at most `cap`.
 *
 * Every file reader is injectable, so the tests set the cgroup files they need.
 */

import fs from 'node:fs';
import os from 'node:os';

/** Memory the wrapper itself keeps (Node and its buffers), left out of what conversions may use. */
export const WRAPPER_RESERVE_BYTES = 64 * 1024 * 1024;

/** A limit at or above this is "no limit" (cgroup v1 writes a number close to 2^63). */
const UNLIMITED = 2 ** 60;

/** @typedef {(file: string) => string | null} ReadFile */

/** @type {ReadFile} */
const readOrNull = (file) => {
    try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
};

/** CPUs of a cgroup quota, or null when there is none. @param {ReadFile} read */
export function cgroupCpus(read) {
    const v2 = read('/sys/fs/cgroup/cpu.max');
    if (v2 !== null) {
        const [quota, period] = v2.trim().split(' ').filter(Boolean);
        const q = Number(quota);
        const p = Number(period || '100000');
        return quota !== 'max' && q > 0 && p > 0 ? q / p : null;
    }
    const q = Number(read('/sys/fs/cgroup/cpu/cpu.cfs_quota_us')?.trim());
    const p = Number(read('/sys/fs/cgroup/cpu/cpu.cfs_period_us')?.trim());
    return q > 0 && p > 0 ? q / p : null;
}

/** Bytes of a cgroup memory limit, or null when there is none. @param {ReadFile} read */
export function cgroupMemory(read) {
    const raw = (read('/sys/fs/cgroup/memory.max') ?? read('/sys/fs/cgroup/memory/memory.limit_in_bytes') ?? '').trim();
    if (raw === '' || raw === 'max') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 && n < UNLIMITED ? n : null;
}

/**
 * @param {{ read?: ReadFile, parallelism?: () => number, totalMemory?: () => number }} [readers]
 * @returns {{ cpus: number, memoryBytes: number }}
 */
export function readMachine({ read = readOrNull, parallelism = os.availableParallelism, totalMemory = os.totalmem } = {}) {
    const quota = cgroupCpus(read);
    const visible = Math.max(1, parallelism());
    return {
        cpus: Math.max(1, quota === null ? visible : Math.min(quota, visible)),
        memoryBytes: cgroupMemory(read) ?? totalMemory(),
    };
}

/** @param {{ cpus: number, memoryBytes: number, jobMemoryBytes: number, cap: number }} p */
export function deriveConcurrency({ cpus, memoryBytes, jobMemoryBytes, cap }) {
    const byCpu = Math.floor(cpus);
    const byMemory = Math.floor((memoryBytes - WRAPPER_RESERVE_BYTES) / jobMemoryBytes);
    return Math.max(1, Math.min(cap, byCpu, byMemory));
}
