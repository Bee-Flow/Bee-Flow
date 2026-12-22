/**
 * The type check's compiler process (./typecheck.mts): the pool that limits how many run at once
 * (STUDIO_APP_CODE_BUILD_CONCURRENCY) and one run of the compiler with its time and memory limit.
 *
 *   await inPool(() => runCompiler(exe, dir, args, { ms, memoryMb }))
 *     -> { exitCode, output, stopped: null | 'timeout' | 'memory', peakKb, truncated }
 *
 * A fresh, fixed environment bounds native threads. Linux runs both compilers behind Landlock
 * and seccomp (scripts/studio-compiler.c), including native file reads and socket calls.
 */

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { envInt } from '../../utils/envNumber.mts';

export const ISOLATION_CODE = 'BF3004';
export const ISOLATION_MESSAGE = 'The server could not start the isolated Studio compiler. Ask the administrator to check the Linux launcher, Landlock and seccomp.';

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
    /** Launcher could not enforce isolation or start the restricted program. */
    isolationFailed?: boolean;
    output: string;
    stopped: null | 'timeout' | 'memory';
    peakKb: number;
    /** The compiler printed more than the byte limit. Its output must be discarded. */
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

export interface RunLimits {
    ms: number;
    memoryMb: number;
    readPeakKb?: (pid: number) => Promise<number>;
    readRoots?: string[];
    /** Vite exchanges JSON over stdin and stdout. Never mix stderr with that protocol. */
    input?: string;
    maxOutput?: number;
}

const LAUNCHER = fileURLToPath(new URL('../../node_modules/.bin/studio-compiler', import.meta.url));

/** Unwrapped runs are only for tests that exercise the raw compiler process. */
function command(exe: string, dir: string, args: string[], roots?: string[]): [string, string[]] {
    if (!roots) return [exe, args];
    return [LAUNCHER, [dir, ...roots, '--', exe, ...args]];
}

function compilerEnv(limits: RunLimits): Record<string, string> {
    if (limits.input !== undefined) return { NODE_ENV: 'production', RAYON_NUM_THREADS: '2', UV_THREADPOOL_SIZE: '2' };
    const env: Record<string, string> = { GOMAXPROCS: GO_PROCS };
    if (limits.memoryMb > 0) env.GOMEMLIMIT = `${limits.memoryMb}MiB`;
    return env;
}

/** Run one compiler in `dir`. Neither process gets the host environment or inherits extra fds. */
export function runCompiler(exe: string, dir: string, args: string[], limits: RunLimits): Promise<RunResult> {
    if (limits.readRoots && process.platform !== 'linux') {
        return Promise.resolve({ isolationFailed: true, exitCode: null, output: '', stopped: null, peakKb: 0, truncated: false });
    }
    const [bin, params] = command(exe, dir, args, limits.readRoots);
    const max = limits.maxOutput ?? OUTPUT_MAX;
    const readPeak = limits.readPeakKb || peakResidentKb;
    return new Promise((resolve) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        let stopped: RunResult['stopped'] = null;
        let peakKb = 0;
        let done = false;
        let truncated = false;
        // Node copies the parent coverage path unless env owns the key. An undefined value omits it from exec.
        const env = { ...compilerEnv(limits), NODE_V8_COVERAGE: undefined };
        const child = spawn(bin, params, { cwd: dir, env, stdio: 'pipe', windowsHide: true });
        const take = (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes <= max) chunks.push(chunk);
            else if (!truncated) {
                truncated = true;
                child.kill('SIGKILL');
            }
        };
        child.stdout.on('data', take);
        if (limits.input === undefined) child.stderr.on('data', take);
        else child.stderr.resume();
        // A killed process may close stdin before the last source bytes are delivered.
        child.stdin.on('error', () => child.kill('SIGKILL'));
        child.stdin.end(limits.input);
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
            // The Linux launcher reserves 125 and 126. Do not retry unconfined or expose stderr.
            if (bin === LAUNCHER && (exitCode === 125 || exitCode === 126 || !child.pid)) {
                return resolve({ isolationFailed: true, exitCode, output: '', stopped, peakKb, truncated });
            }
            resolve({ exitCode, output: Buffer.concat(chunks).toString('utf8'), stopped, peakKb, truncated });
        };
        child.on('error', () => finish(null));
        child.on('close', (code) => finish(code));
    });
}
