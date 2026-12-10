/**
 * The derive rules of a table for ONE RUN of a writer (a file of the mailbox import, a backfill
 * job, a try-out): the rules compiled once (deriveCompile.mts), with what the two kinds that
 * reach outside a row need: the sandbox session of the `code` rules (deriveCodeSession.mts,
 * opened when the first batch reaches one) and the resolver of the `link` rules (deriveLinks.mts,
 * with its memory of the run).
 *
 *   const derive = openDerive({ app, model, table }, { available });
 *   try { for (const batch of batches) rows = (await derive.apply(batch)).rows; } finally { derive.close(); }
 *
 * `available`: the fields the writer supplies. A rule that reads a stored field outside it is
 * left out of the run and its target is not touched (a file without the description column must
 * not empty what the rules made of it earlier). Without it every rule runs (a backfill reads the
 * whole row).
 *
 * `apply` never throws for a row: a failure leaves the rule's target empty for that row and is
 * counted (`errors()` is the run's total). The first STUDIO_DERIVE_FAILURE_SAMPLE failures of the
 * run (default 20, 0 = none) are kept with their row (its position in the run, from 1), rule,
 * field and reason (`failures()`), so a writer can show which rows and rules failed.
 */

import { compileDerive, type CompiledDerive, type DeriveFailure, type DeriveRun } from './deriveCompile.mts';
import { envInt } from '../../utils/envNumber.mts';
import { deriveCode, type DeriveCode, type DeriveCodeDeps } from './deriveCodeSession.mts';
import { linkResolver, type LinkDeps } from './deriveLinks.mts';
import { rulesOf, type CodeRule, type DeriveRule, type DeriveTable, type Obj } from './deriveShape.mts';

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[] };

export type DeriveSessionOpts = {
    /** The rules to run instead of the table's own (a try-out of unsaved rules). */
    rules?: DeriveRule[];
    available?: Iterable<string> | null;
    /** Nothing is written: a linked row that would be created is not (deriveLinks.mts PENDING_LINK). */
    dryRun?: boolean;
    /** Filled with the rows the link rules add, per linked table id. */
    added?: Map<string, string[]>;
    /** How long the code rules wait for a free sandbox slot (default: as long as an import waits). */
    codeSlotWaitMs?: number;
    deps?: LinkDeps & { openCode?: DeriveCodeDeps['open'] };
};

export type DeriveSession = {
    /** False when no rule runs: `apply` then hands the rows back as they are. */
    active: boolean;
    targets: string[];
    sources: string[];
    skipped: string[];
    /**
     * `positions`: the row of the run (from 1) each row is, when the writer left rows out before
     * the rules (the row filter of a file import); without it the rows count on from the last batch.
     */
    apply: (rows: Obj[], opts?: { explain?: boolean; positions?: number[] }) => Promise<DeriveRun>;
    /** Failures so far, one per row and rule. */
    errors: () => number;
    /** The first failures of the run, each with its row's position in the run (from 1). */
    failures: () => DeriveFailure[];
    close: () => void;
};

/** STUDIO_DERIVE_FAILURE_SAMPLE: the failures a run keeps to show, at most (0 = none). */
export const DEFAULT_FAILURE_SAMPLE = 20;
const failureSample = (): number => envInt('STUDIO_DERIVE_FAILURE_SAMPLE', DEFAULT_FAILURE_SAMPLE, { min: 0 });

const IDLE: DeriveSession = Object.freeze({
    active: false, targets: [], sources: [], skipped: [],
    apply: async (rows: Obj[]) => ({ rows, errors: 0, rowErrors: null, failedRules: [], failures: [] }),
    errors: () => 0,
    failures: () => [],
    close: () => {},
});

/** True when the table has rules to run at all (a cheap test before anything is loaded). */
export function hasDerive(table: { derive?: unknown } | null | undefined): boolean {
    return rulesOf(table).length > 0;
}

/** Open the rules of `table` (or `opts.rules`) for one run. Throws on rules the validator refuses. */
export function openDerive(ctx: { app: App; model: Model; table: DeriveTable }, opts: DeriveSessionOpts = {}): DeriveSession {
    const rules = opts.rules || rulesOf(ctx.table);
    if (!rules.length) return IDLE;
    const compiled: CompiledDerive = compileDerive(ctx.table, { rules, available: opts.available ?? null });
    if (!compiled.targets.length) return { ...IDLE, skipped: compiled.skipped };
    let code: DeriveCode | null = null;
    const links = compiled.hasLink ? linkResolver(ctx, { dryRun: opts.dryRun, deps: opts.deps, added: opts.added }) : null;
    let errors = 0;
    let seen = 0;
    const kept: DeriveFailure[] = [];
    const keep = failureSample();
    const io = {
        code: (rule: CodeRule, rows: Obj[]) => {
            code ??= deriveCode(rules.filter((r): r is CodeRule => r.kind === 'code'), { concurrencyKey: ctx.app.organizationId ?? null, open: opts.deps?.openCode, slotWaitMs: opts.codeSlotWaitMs });
            return code.run(rule, rows);
        },
        ...(links ? { link: links.resolve } : {}),
    };
    return {
        active: true, targets: compiled.targets, sources: compiled.sources, skipped: compiled.skipped,
        apply: async (rows, runOpts = {}) => {
            const { positions, ...rest } = runOpts;
            const out = await compiled.run(rows, io, { ...rest, keepFailures: keep - kept.length });
            errors += out.errors;
            for (const f of out.failures) kept.push({ ...f, row: positions?.[f.row] ?? seen + f.row + 1 });
            seen += rows.length;
            return out;
        },
        errors: () => errors,
        failures: () => kept.slice(),
        close: () => { code?.close(); code = null; },
    };
}
