/**
 * The `code` rules of a table in the code sandbox, for one run (a file, a backfill job, a
 * try-out): ONE sandbox session for all of them (automation/codeSandboxSession.mts: one slot, one
 * isolate, compiled once), one call per batch of rows. The slot comes from the pool of long-run
 * sessions, not the one automation and action code steps share.
 *
 *   const code = deriveCode({ concurrencyKey: orgId });
 *   try { await derive.run(batch, { code: code.run }); } finally { code.close(); }
 *
 * The author writes `function derive(row) { return { <target>: value } }`. Each rule's source
 * sits in a function scope of its own, so two rules cannot see each other's names. The wrapper
 * around them is the only `main` the session calls:
 *
 *   main({ rule, targets, rows }) → rows.map((row) => { try { return derive(row) } catch (e) { return { __error: String(e) } } })
 *
 * so an error in one row is that row's, and only the rule's targets leave the isolate (anything
 * else the function returned is dropped there). No bridges: the code gets a row and returns
 * values, nothing more. Opening is lazy (a run whose rows never reach a code rule takes no slot)
 * and waits for a busy server instead of failing halfway through a file.
 *
 * Never throws for a row. A batch the sandbox refuses (CPU, memory, no slot in time) throws to
 * the caller, deriveCompile.mts, which counts every row of that batch and leaves its targets as
 * they were. An open that failed is not kept: the next batch tries to open again.
 */

import { envInt } from '../../utils/envNumber.mts';
import type { CodeRule, Obj } from './deriveShape.mts';
import type { Session, SessionOptions } from '../../automation/codeSandboxSession.mts';
import { openCodeSession } from '../codeSandboxDoor.mts';

/** STUDIO_DERIVE_CODE_CPU_MS: CPU one batch of rows may use in a code rule (the sandbox caps it at 10 s). */
export const DEFAULT_CODE_CPU_MS = 5000;
/** STUDIO_DERIVE_SLOT_WAIT_MS: how long a run waits for a free sandbox slot before its code rules count as failed. */
export const DEFAULT_SLOT_WAIT_MS = 600_000;
/** Rows of one sandbox call, and their size as JSON, at most. */
export const MAX_CALL_ROWS = 1000;
export const MAX_CALL_BYTES = 768 * 1024;
const WALL_MS = 30_000;

export type DeriveCodeDeps = {
    concurrencyKey?: string | null;
    /** How long to wait for a free sandbox slot (default STUDIO_DERIVE_SLOT_WAIT_MS). */
    slotWaitMs?: number;
    open?: (opts: SessionOptions) => Promise<Session>;
};

export type DeriveCode = {
    run: (rule: CodeRule, rows: Obj[]) => Promise<unknown[]>;
    close: () => void;
    /** Sandbox calls made (a test reads it). */
    calls: () => number;
};

/** The one script of a session: every rule's `derive` in its own scope, and the batch wrapper. */
export function wrapCode(rules: CodeRule[]): string {
    const parts = rules.map((r) => `__rules[${JSON.stringify(r.id)}] = (function () {\n${r.code}\n;return typeof derive === 'function' ? derive : null;\n})();`);
    return `const __rules = Object.create(null);
${parts.join('\n')}
function main(inputs) {
    const fn = __rules[inputs.rule];
    if (typeof fn !== 'function') throw new Error('The code must define a function derive(row).');
    const targets = inputs.targets;
    const plain = (v) => (v === undefined || v === null ? null : (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : {}));
    return inputs.rows.map((row) => {
        let out;
        try { out = fn(row); } catch (e) { return { __error: String(e).slice(0, 300) }; }
        if (out === null || typeof out !== 'object' || Array.isArray(out)) return { __error: 'derive(row) must return an object' };
        const kept = {};
        for (const t of targets) kept[t] = plain(out[t]);
        return kept;
    });
}`;
}

/** The rows as plain JSON values (a Date as its ISO text), in calls that stay under the size cap. */
function chunks(rows: Obj[]): Array<{ at: number; rows: Obj[] }> {
    const out: Array<{ at: number; rows: Obj[] }> = [];
    let current: Obj[] = [];
    let size = 0;
    let at = 0;
    rows.forEach((row, i) => {
        const text = JSON.stringify(row) || '{}';
        if (current.length && (size + text.length > MAX_CALL_BYTES || current.length >= MAX_CALL_ROWS)) {
            out.push({ at, rows: current });
            current = [];
            size = 0;
            at = i;
        }
        current.push(JSON.parse(text) as Obj);
        size += text.length;
    });
    if (current.length) out.push({ at, rows: current });
    return out;
}

/** The code rules of one run. `rules` are all the code rules that may be asked for. */
export function deriveCode(rules: CodeRule[], deps: DeriveCodeDeps = {}): DeriveCode {
    const open = deps.open || openCodeSession;
    let session: Promise<Session> | null = null;
    let calls = 0;
    const opened = (): Promise<Session> => {
        if (session) return session;
        const opening = open({
            code: wrapCode(rules),
            limits: { cpuMs: envInt('STUDIO_DERIVE_CODE_CPU_MS', DEFAULT_CODE_CPU_MS, { min: 50 }), wallMs: WALL_MS },
            concurrencyKey: deps.concurrencyKey ?? null,
            slotWaitMs: deps.slotWaitMs ?? envInt('STUDIO_DERIVE_SLOT_WAIT_MS', DEFAULT_SLOT_WAIT_MS, { min: 0 }),
            // Held for the whole run: a pool of its own, so automation code steps keep theirs.
            longRun: true,
        });
        session = opening;
        // An open that failed (no slot in time) is not kept: the next batch asks again.
        opening.catch(() => { if (session === opening) session = null; });
        return opening;
    };
    const run = async (rule: CodeRule, rows: Obj[]): Promise<unknown[]> => {
        const s = await opened();
        const out: unknown[] = [];
        for (const chunk of chunks(rows)) {
            calls += 1;
            const result = await s.run({ rule: rule.id, targets: rule.targets, rows: chunk.rows });
            if (!Array.isArray(result) || result.length !== chunk.rows.length) throw new Error('the code returned something else than one result per row');
            out.push(...result);
        }
        return out;
    };
    const close = (): void => {
        const pending = session;
        session = null;
        if (pending) pending.then((s) => s.close(), () => {});
    };
    return { run, close, calls: () => calls };
}
