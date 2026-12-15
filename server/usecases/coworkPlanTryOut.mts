/**
 * A try-out that is waited for: run a plan's definition once in test mode (the automation runner's dry run, the same
 * as "Try it first", ./coworkPlanTry.mts: reads for real, AI steps for real, nothing that changes or sends leaves Bee
 * Flow) and judge how it went, as FACTS (core/cowork/plan/planTryFacts.mts). Two callers:
 *
 *   - the planner (./coworkPlanner.mts, ./coworkPlannerTry.mts) tries every draft before its owner sees it and repairs
 *     from the facts;
 *   - the automatic resolver (./coworkAutoResolve.mts) proves a fix of the wiring with it when the run that failed
 *     never reached the steps a replay would need.
 *
 * And the record of the item's last try-out (stores/coworkPlanTries.mts), which the plan card shows and approval reads.
 * What is kept is counts, the plan's titles and the plan's own sentences: never a value the try-out read.
 */

import { createRequire } from 'node:module';
import type { Definition, ToolLookups } from '../core/cowork/plan/planTypes.mts';
import type { SourceRow } from '../core/cowork/plan/planSource.mts';
import type { RecordingDeps } from '../core/cowork/replay/recordingOf.mts';
import type { CoworkPlanTries, PlanTryRecord, TryStatus } from '../stores/coworkPlanTries.mts';
import { tryCopyOf } from '../core/cowork/plan/planRunCopy.mts';
import { recordedStepsOf } from '../core/cowork/replay/recordingOf.mts';
import { planFingerprint } from '../core/cowork/plan/planPermissions.mts';
import { factsOfTry, failingFacts, trySummaryOf, type TryFact, type TrySummary } from '../core/cowork/plan/planTryFacts.mts';
import { cellFactsOf, type CellsOf } from '../core/cowork/plan/planTableCells.mts';
import { WIRING_OPTIONS } from './coworkPlanRefs.mts';

const nodeRequire = createRequire(import.meta.url);

interface Item { id: string; userId: string }
interface RunRow { id?: string; status?: string | null }

export interface TryVerdict {
    tryId: string | null;
    /** The runner's word for how it ended. */
    status: string;
    passed: boolean;
    facts: TryFact[];
    summary: TrySummary;
    /** The facts that made it fail, as plain sentences. */
    problems: string[];
}

export interface TryOutDeps {
    executeAutomation: (automation: SourceRow, opts: Record<string, unknown>) => Promise<RunRow | null | undefined>;
    recording: RecordingDeps;
    lookups: ToolLookups;
    /** The columns a held table write leaves empty that its table needs (core/cowork/plan/planTableCells.mts). */
    cellsOf?: CellsOf;
}

export function tryOutDeps(): TryOutDeps {
    const store = () => nodeRequire('../stores/automationStore') as RecordingDeps;
    const { toolLookups } = nodeRequire('../core/cowork/plan/planLookups.mts') as typeof import('../core/cowork/plan/planLookups.mts');
    return {
        executeAutomation: (a, o) => (nodeRequire('../core/automationRunner') as { executeAutomation: TryOutDeps['executeAutomation'] }).executeAutomation(a, o),
        recording: { getRun: (id) => store().getRun(id), getRunStepsForChain: (id) => store().getRunStepsForChain(id), getRunFullOutput: (r, s, a) => store().getRunFullOutput(r, s, a) },
        lookups: toolLookups(),
    };
}

const fromWhere = (from: string): string => (from === 'the start of the run' ? from : `'${from}'`);

/** One fact as the sentence its owner reads: the step and what it needs by their titles, never a field or an error class. */
export function factSentence(f: TryFact): string {
    switch (f.kind) {
        case 'step_failed': {
            const from = f.reads[0];
            if (f.errorClass === 'ai_failed') return `The AI could not complete '${f.step}'.`;
            if (f.errorClass === 'datetime_unresolved_input' && from) return `'${f.step}' could not read a date from ${fromWhere(from.from)}.`;
            return from ? `'${f.step}' did not work with what it got from ${fromWhere(from.from)}.` : `'${f.step}' did not work.`;
        }
        case 'list_missing': return `'${f.step}' needs a list from '${f.from}', and found none.`;
        case 'cells_missing': return f.fields.length === 1
            ? `'${f.step}' does not fill in '${f.fields[0]}', which the table '${f.table}' needs.`
            : `'${f.step}' does not fill in ${f.fields.map((n) => `'${n}'`).join(', ')}, which the table '${f.table}' needs.`;
        case 'not_reached': return `'${f.step}' was not reached.`;
        default: return f.message;
    }
}

/** What an owner reads about a try-out that failed: what made it fail. Advice only when nothing else says why. */
const problemsOf = (facts: TryFact[], failing: TryFact[]): TryFact[] => {
    const told = failing.filter((f) => f.kind !== 'not_reached');
    return told.length > 0 ? told : failing.length > 0 ? failing : facts;
};

/** How a finished try-out went, from what it recorded. */
export function verdictOf(definition: Definition, steps: Parameters<typeof factsOfTry>[1], ended: string, lookups: ToolLookups, cells: TryFact[] = []): Omit<TryVerdict, 'tryId'> {
    const facts = [...cells, ...factsOfTry(definition, steps, ended, lookups, WIRING_OPTIONS)];
    const failing = failingFacts(facts);
    const passed = ended === 'success' && failing.length === 0;
    return { status: ended, passed, facts, summary: trySummaryOf(definition, steps, lookups), problems: (passed ? [] : problemsOf(facts, failing)).map(factSentence) };
}

/** Run `definition` of the item's plan automation once in test mode, wait for it, and judge it. */
export async function tryDefinition({ item, automation, definition, onDryRunStep, onRunCreated }: { item: Item; automation: SourceRow; definition: Definition; onDryRunStep?: (id: string) => void; onRunCreated?: (tryId: string) => void }, deps: TryOutDeps = tryOutDeps()): Promise<TryVerdict> {
    const row = await deps.executeAutomation({ ...automation, definition: tryCopyOf(definition) }, {
        triggerKind: 'dry_run', mode: 'dry_run', startedByUserId: item.userId, origin: 'api',
        // Nobody answers a pause in a try-out: an approval is answered with a marked, made-up answer.
        pausesRequested: false, onDryRunStep,
        onRunCreated: (run: RunRow) => { if (run?.id) onRunCreated?.(run.id); },
    });
    if (!row?.id) return { tryId: null, status: 'error', passed: false, facts: [], summary: { reads: [], ai: 0, held: 0 }, problems: ['The try-out did not start.'] };
    const steps = await recordedStepsOf(row.id, deps.recording);
    return { tryId: row.id, ...verdictOf(definition, steps, String(row.status ?? 'error'), deps.lookups, await (deps.cellsOf ?? cellFactsOf)(definition, steps, automation, deps.lookups)) };
}

/** What the item's try-out record says after a try-out that ended. */
export function recordFor(automationId: string, definition: Definition, verdict: Pick<TryVerdict, 'tryId' | 'passed' | 'summary' | 'problems'>, extra: { required: boolean; rounds: number }): PlanTryRecord {
    const status: TryStatus = verdict.passed ? 'passed' : 'failed';
    return { automationId, fingerprint: planFingerprint(definition), tryId: verdict.tryId, status, required: extra.required, summary: verdict.summary, problems: verdict.problems, rounds: extra.rounds, at: new Date().toISOString() };
}

/** A plan that was not tried (it still has findings, or the budget is used up), with why. */
export function untriedRecord(automationId: string, definition: Definition, problems: string[], extra: { required: boolean; rounds: number }): PlanTryRecord {
    return { automationId, fingerprint: planFingerprint(definition), tryId: null, status: 'untried', required: extra.required, summary: null, problems, rounds: extra.rounds, at: new Date().toISOString() };
}

export const planTries = (): CoworkPlanTries => (nodeRequire('../stores/coworkPlanTries.mts') as typeof import('../stores/coworkPlanTries.mts')).coworkPlanTries();
