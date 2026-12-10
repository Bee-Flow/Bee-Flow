/**
 * A SESSION of the code sandbox (codeSandbox.js): the same code called many times.
 *
 * runCode builds and throws away a whole V8 isolate per call, and takes a concurrency slot per
 * call. A caller that runs one piece of code over a file of a few hundred thousand rows in batches would do that
 * hundreds of times, and a busy moment halfway would fail the file. A session takes ONE slot and ONE
 * isolate, compiles the code once and calls its `main(inputs)` per batch:
 *
 *   const session = await openSession({ code, limits, concurrencyKey, slotWaitMs });
 *   try { for (const batch of batches) out.push(await session.run({ rows: batch })); }
 *   finally { session.close(); }
 *
 * What it keeps of runCode: the isolate (separate heap, the memory limit), the clamp on every
 * limit, the CPU limit and the wall clock PER CALL, the result cap measured inside the isolate,
 * errors said in the author's own lines. What it leaves out: every bridge. There is no ctx, no
 * inputs global, no host callback of any kind; the guest holds no isolated-vm object (the host
 * holds the one reference, to `main`). `main` is called synchronously: code that returns a
 * promise gets an error, because V8's timeout only bounds synchronous work.
 *
 * A BUSY SERVER. Opening waits for a slot like any run; when the queue answers "busy" it asks
 * again, until `slotWaitMs` has passed. Only then does it fail. A `longRun` session (one that
 * holds its slot for a whole job or file) queues in a pool of its own with the same caps, so
 * hours of a backfill never leave an org's automation code steps without a slot.
 *
 * AN ISOLATE THAT DIED (out of memory, or stopped by the wall clock) is replaced on the next
 * call, at most MAX_REBUILDS times per session, in the slot the session already holds.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Limits = { memoryMb?: number; cpuMs?: number; wallMs?: number };
type Clamped = { memoryMb: number; cpuMs: number; wallMs: number };
type Slots = { acquireSlot: (o: { key?: string }) => Promise<() => void> };

type Ref = { apply: (recv: undefined, args: unknown[], opts: object) => Promise<unknown>; release: () => void };
type Script = { run: (context: unknown, opts: object) => Promise<Ref>; release: () => void };
type Context = { release: () => void };
type Isolate = {
    isDisposed: boolean;
    createContext: () => Promise<Context>;
    compileScript: (code: string, opts: object) => Promise<Script>;
    dispose: () => void;
};
type Ivm = { Isolate: new (opts: { memoryLimit: number; onCatastrophicError: (m: string) => void }) => Isolate };

type SandboxInternals = {
    isAvailable: () => boolean;
    loadError: () => string | null;
    describeCodeError: (e: unknown) => string;
    clampLimits: (l: Limits) => Clamped;
    RESULT_CAP: number;
};

export type SessionOptions = {
    /** Source that defines `function main(inputs)`. */
    code: string;
    limits?: Limits;
    /** The fairness unit of the concurrency cap: the organisation. */
    concurrencyKey?: string | null;
    /** How long opening keeps asking for a slot while the server is busy (ms; 0: one try). */
    slotWaitMs?: number;
    /** The slot pool (default: the one every code step shares; a test brings its own). */
    slots?: Slots;
    /**
     * The session holds its slot for a whole run (a backfill job, a file import: minutes to
     * hours): it takes it from a pool of its own, with the same caps, so it never takes the
     * slots that single code steps share.
     */
    longRun?: boolean;
};

export type Session = {
    /** One call of main(inputs). Throws the sandbox's own sentences (CPU, wall clock, an error in the code). */
    run: (inputs: unknown) => Promise<unknown>;
    close: () => void;
    /** Isolates replaced after one died. */
    rebuilds: () => number;
};

/** Times a session replaces an isolate that died. */
export const MAX_REBUILDS = 3;

const BUSY_PREFIX = 'Code steps are busy';

/** Whether an error is the slot queue's "busy". */
export function isBusyError(e: unknown): boolean {
    return e instanceof Error && e.message.startsWith(BUSY_PREFIX);
}

const sandbox = (): SandboxInternals => nodeRequire('./codeSandbox.js') as SandboxInternals;
/** The sandbox module itself, for a caller that reaches the sandbox and its sessions through one require. */
export const codeSandbox = (): unknown => sandbox();

type SlotsModule = Slots & { createSlots: () => Slots & { stats: () => { running: number; waiting: number } } };
const slotsModule = (): SlotsModule => nodeRequire('./codeSandboxSlots') as SlotsModule;
let longRun: ReturnType<SlotsModule['createSlots']> | null = null;
/** The pool of the long-run sessions: the caps of the shared pool, its slots its own. */
const longRunSlots = (): ReturnType<SlotsModule['createSlots']> => {
    longRun ??= slotsModule().createSlots();
    return longRun;
};
/** How many long-run sessions hold or wait for a slot (a test reads it). */
export const longRunSlotStats = (): { running: number; waiting: number } => longRunSlots().stats();

async function patientSlot(slots: Slots, key: string | null, waitMs: number): Promise<() => void> {
    const deadline = Date.now() + Math.max(0, waitMs);
    for (;;) {
        try {
            return await slots.acquireSlot(key === null ? {} : { key });
        } catch (e) {
            if (!isBusyError(e) || Date.now() >= deadline) throw e;
        }
    }
}

const PREFIX = '(() => {\n';

function suffixOf(resultCap: number): string {
    return `
    if (typeof main !== 'function') throw new Error('The code must define main(inputs).');
    return (inputs) => {
        const out = main(inputs);
        // Measured HERE, before the value is copied into the host heap.
        let size = 0;
        try { size = (JSON.stringify(out) || '').length; } catch (_) { size = 0; }
        if (size > ${resultCap}) {
            throw new Error('The code returned ' + Math.ceil(size / 1024) + ' KB; the most a code step may return is ${resultCap / 1024} KB.');
        }
        return out;
    };
})()`;
}

type Box = { isolate: Isolate; context: Context; script: Script; main: Ref };

function releaseBox(box: Box | null): void {
    if (!box) return;
    for (const part of [box.main, box.script, box.context]) {
        try { part.release(); } catch { /* already released with its isolate */ }
    }
    try { if (!box.isolate.isDisposed) box.isolate.dispose(); } catch { /* already disposed */ }
}

/** A fresh isolate with the code compiled and `main` held by the host. Throws the author's error. */
async function buildBox(code: string, lim: Clamped): Promise<Box> {
    const ivm = nodeRequire('isolated-vm') as Ivm;
    const sb = sandbox();
    const isolate = new ivm.Isolate({
        memoryLimit: lim.memoryMb,
        onCatastrophicError: (message) => {
            (nodeRequire('../telemetry/log') as { error: (m: string) => void }).error(`[codeSandbox] catastrophic isolate error, aborting the process: ${message}`);
            process.abort();
        },
    });
    const partial: Partial<Box> = { isolate };
    try {
        partial.context = await isolate.createContext();
        // The author's line 1 is one line down the compiled script (see runCode on lineOffset).
        partial.script = await isolate.compileScript(PREFIX + code + suffixOf(sb.RESULT_CAP), { filename: 'step.js', lineOffset: -(PREFIX.split('\n').length - 1) });
        partial.main = await partial.script.run(partial.context, { timeout: lim.cpuMs, reference: true });
        return partial as Box;
    } catch (e) {
        for (const part of [partial.script, partial.context]) { try { part?.release(); } catch { /* gone with the isolate */ } }
        try { if (!isolate.isDisposed) isolate.dispose(); } catch { /* already disposed */ }
        throw new Error(`Code step error: ${sb.describeCodeError(e)}`);
    }
}

/** One call, with the wall clock around it. `timedOut` tells a wall-clock stop from the rest. */
async function callMain(box: Box, inputs: unknown, lim: Clamped): Promise<unknown> {
    let timedOut = false;
    const wall = setTimeout(() => { timedOut = true; try { box.isolate.dispose(); } catch { /* already disposed */ } }, lim.wallMs);
    try {
        return await box.main.apply(undefined, [inputs], { timeout: lim.cpuMs, arguments: { copy: true }, result: { copy: true } });
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (timedOut) throw new Error(`Code step exceeded wall-clock limit (${lim.wallMs}ms)`);
        if (/Script execution timed out/i.test(message)) throw new Error(`Code step exceeded CPU limit (${lim.cpuMs}ms)`);
        throw new Error(`Code step error: ${sandbox().describeCodeError(e)}`);
    } finally {
        clearTimeout(wall);
    }
}

/** Open a session: a slot, an isolate, the code compiled. Throws when the sandbox is missing, busy for too long, or the code does not compile. */
export async function openSession(opts: SessionOptions): Promise<Session> {
    const sb = sandbox();
    if (!sb.isAvailable()) throw new Error(`Code step disabled: ${sb.loadError() || 'isolated-vm not installed'}`);
    const lim = sb.clampLimits(opts.limits || {});
    const slots = opts.slots || (opts.longRun ? longRunSlots() : slotsModule());
    const release = await patientSlot(slots, opts.concurrencyKey ?? null, opts.slotWaitMs ?? 0);
    let box: Box | null = null;
    try {
        box = await buildBox(opts.code, lim);
    } catch (e) {
        release();
        throw e;
    }
    let closed = false;
    let rebuilds = 0;
    const run = async (inputs: unknown): Promise<unknown> => {
        if (closed) throw new Error('Code step error: the session is closed');
        if (!box || box.isolate.isDisposed) {
            if (rebuilds >= MAX_REBUILDS) throw new Error('Code step error: the code ran out of memory or time too often');
            releaseBox(box);
            box = null;
            rebuilds += 1;
            box = await buildBox(opts.code, lim);
        }
        return callMain(box, inputs, lim);
    };
    const close = (): void => {
        if (closed) return;
        closed = true;
        releaseBox(box);
        box = null;
        release();
    };
    return { run, close, rebuilds: () => rebuilds };
}
