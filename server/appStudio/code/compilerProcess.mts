/**
 * The type check's compiler process (./typecheck.mts): the pool that limits how many run at once
 * (STUDIO_APP_CODE_BUILD_CONCURRENCY) and one run of the compiler with its time and memory limit.
 *
 *   await inPool(() => runCompiler(exe, dir, args, { ms, memoryMb }))
 *     -> { exitCode, output, stopped: null | 'timeout' | 'memory', peakKb, truncated }
 *
 * The process gets no environment of the server, only GOMAXPROCS and GOMEMLIMIT. Its output is
 * kept up to OUTPUT_MAX; `truncated` says when there was more (the caller must then not trust it).
 */

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { envInt } from '../../utils/envNumber.mts';

export const OUTPUT_MAX = 2 * 1024 * 1024;
const WATCH_MS = 10;
const GO_PROCS = '2';

export function buildConcurrency(): number { return envInt('STUDIO_APP_CODE_BUILD_CONCURRENCY', 2, { min: 1 }); }

// ── The pool ────────────────────────────────────────────────────────

let running = 0;
const waiting: Array<() => void> = [];

/**
 * Run `fn` in one of the pool's places. A check that ends hands its place straight to the next
 * waiting one (`running` stays as it is), so a caller that arrives in between never takes it too.
 */
export async function inPool<T>(fn: () => Promise<T>): Promise<T> {
    if (running >= buildConcurrency()) await new Promise<void>((resolve) => { waiting.push(resolve); });
    else running += 1;
    try {
        return await fn();
    } finally {
        const next = waiting.shift();
        if (next) next(); else running -= 1;
    }
}

/** For tests: how many checks hold a place, and how many wait. */
export function _poolState(): { running: number; waiting: number } {
    return { running, waiting: waiting.length };
}

// ── One process ─────────────────────────────────────────────────────

export interface RunResult {
    exitCode: number | null;
    output: string;
    stopped: null | 'timeout' | 'memory';
    peakKb: number;
    /** The compiler printed more than OUTPUT_MAX; `output` is its start only. */
    truncated: boolean;
}

/** Peak resident memory of a process in kB (VmHWM), or 0 when it cannot be read. */
export async function peakResidentKb(pid: number): Promise<number> {
    try {
        const status = await readFile(`/proc/${pid}/status`, 'utf8');
        for (const line of status.split('\n')) {
            if (!line.startsWith('VmHWM:')) continue;
            const n = Number.parseInt(line.slice(6).trim(), 10);
            return Number.isFinite(n) ? n : 0;
        }
    } catch {
        // gone, or not Linux
    }
    return 0;
}

export interface RunLimits { ms: number; memoryMb: number; readPeakKb?: (pid: number) => Promise<number> }

/** Run tsc in `dir` with the limits; never throws for the compiler's own failure. */
export function runCompiler(exe: string, dir: string, args: string[], limits: RunLimits): Promise<RunResult> {
    const env: Record<string, string> = { GOMAXPROCS: GO_PROCS };
    if (limits.memoryMb > 0) env.GOMEMLIMIT = `${limits.memoryMb}MiB`;
    const readPeak = limits.readPeakKb || peakResidentKb;
    return new Promise((resolve) => {
        let output = '';
        let stopped: RunResult['stopped'] = null;
        let peakKb = 0;
        let done = false;
        let truncated = false;
        const child = spawn(exe, args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        const take = (chunk: Buffer) => {
            if (output.length < OUTPUT_MAX) output += chunk.toString('utf8');
            else truncated = true;
        };
        child.stdout.on('data', take);
        child.stderr.on('data', take);
        const stop = (why: 'timeout' | 'memory') => {
            if (done || stopped) return;
            stopped = why;
            child.kill('SIGKILL');
        };
        const timer = limits.ms > 0 ? setTimeout(() => stop('timeout'), limits.ms) : null;
        const watch = limits.memoryMb > 0 && child.pid ? setInterval(() => {
            void readPeak(child.pid as number).then((kb) => {
                peakKb = Math.max(peakKb, kb);
                if (kb > limits.memoryMb * 1024) stop('memory');
            });
        }, WATCH_MS) : null;
        const finish = (exitCode: number | null) => {
            if (done) return;
            done = true;
            if (timer) clearTimeout(timer);
            if (watch) clearInterval(watch);
            resolve({ exitCode, output, stopped, peakKb, truncated: truncated || output.length > OUTPUT_MAX });
        };
        child.on('error', (err) => { output += String(err.message); finish(null); });
        child.on('close', (code) => finish(code));
    });
}
