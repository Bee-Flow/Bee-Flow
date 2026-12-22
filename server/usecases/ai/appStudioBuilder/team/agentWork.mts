/**
 * One piece of work of a planned agent in a team run: its loop, the save of its part, and what is
 * true of the app when it did NOT finish (the run is ./teamRun.mts, the save ./runSaving.mts).
 *
 * An agent's changes to the definition wait in its own draft and land whole or not at all. Three
 * kinds of agent also write beside the definition, at the moment a tool runs. For each the run
 * keeps "never half built" its own way:
 *
 *   data    a table is made in the database when the agent makes it, with its rows. It cannot be
 *           taken back, so the agent works alone (nobody builds on a half-made model), what it
 *           renamed or removed is written into the plan's contract for the agents after it, and
 *           when it did not finish the summary names the tables it made or changed: they stay.
 *   code    a file is stored when a tool writes it. The files are kept before the agent starts
 *           and put back when its work did not land (./codeRestore.mts).
 *   tests   a saved test is stored at once, and the AI only ever adds to one. When the agent did
 *           not finish the summary names the tests it saved: they stay.
 */

import { createRequire } from 'node:module';
import { runAgentLoop } from './agentLoop.mts';
import type { PlannedAgent, TeamPlan } from './teamPlan.mts';
import { agentNote, completionNote, fixNote } from './teamNotes.mts';
import { assignmentGaps, hasGaps } from './assignment.mts';
import type { Gaps } from './assignment.mts';
import { contractLines, modelChanges, touchedTables } from './modelChanges.mts';
import { keepCode, putCodeBack } from './codeRestore.mts';
import type { KeptCode } from './codeRestore.mts';
import { readBase } from './landing.mts';
import { settle } from './runSaving.mts';
import { msg } from './runMsg.mts';
import type { Finding } from './checks.mts';
import type { TeamRequest } from './agentGate.mts';
import type { AgentRow } from './runTypes.mts';
import type { TeamRun } from './teamRun.mts';

const nodeRequire = createRequire(import.meta.url);

/** The tools that save a test: what a tests agent leaves in the app is named by them. */
export const TEST_SAVES: ReadonlySet<string> = new Set(['app_save_test', 'app_upsert_test']);

/** The name of the test a save call wrote, from the call's arguments as its step shows them (JSON, cut when long). */
export function savedTestName(args: unknown): string {
    if (typeof args !== 'string') return args !== null && typeof args === 'object' && typeof (args as { name?: unknown }).name === 'string' ? (args as { name: string }).name : '';
    try {
        return savedTestName(JSON.parse(args));
    } catch {
        return /"name"\s*:\s*"([^"]*)"/.exec(args)?.[1] ?? '';
    }
}

const CONTRACT_CHANGED = 'CHANGED BY THE DATA MODEL AGENT SINCE THIS PLAN WAS WRITTEN (this is how it is now; the text above may still use an old name):';

export interface WorkSpec {
    message: string;
    /** The agent has more work after this: its row stays at work. */
    more?: boolean;
    /** A round of fixes: what the checks found in its part and what others asked about it. */
    fix?: { findings: Finding[]; requests: TeamRequest[]; round: number };
    /** The one more round of an agent that said it was finished without building all its part was given. */
    completion?: Gaps;
}

/** The data model as it is stored now; null when it cannot be read. */
async function storedModel(run: TeamRun): Promise<unknown> {
    try {
        if (run.input.deps.dataModel) return await run.input.deps.dataModel(run.input.appId);
        const read = await readBase(run.partDeps, run.input.appId);
        if (!read) return null;
        const store = nodeRequire('../../../../stores/studioAppDataStore') as { getDataModel: (appId: string, ownerId: string) => Promise<{ model?: unknown } | null> };
        return (await store.getDataModel(run.input.appId, read.app.userId))?.model ?? null;
    } catch {
        return null;
    }
}

/** What the data model agent changed: into the contract the other agents read, and (unfinished) into what the person is told. */
function noteModel(run: TeamRun, before: unknown, after: unknown, finished: boolean): void {
    const changes = modelChanges(before, after);
    const lines = contractLines(changes);
    const plan = run.plan as TeamPlan;
    if (lines.length) {
        const head = plan.contract.includes(CONTRACT_CHANGED) ? '' : `\n\n${CONTRACT_CHANGED}`;
        plan.contract = `${plan.contract}${head}\n${lines.map((l) => `- ${l}`).join('\n')}`.trim();
    }
    const stay = touchedTables(changes);
    if (!finished && stay.length) run.left.push(msg('left_data_stays', { tables: stay.join(', ') }));
}

async function codeBack(run: TeamRun, kept: KeptCode): Promise<void> {
    try {
        const paths = await putCodeBack(kept, { orgId: run.input.orgId, userId: run.input.actorId });
        if (paths.length) run.left.push(msg('left_code_back', { count: paths.length }));
    } catch {
        // The files could not be put back: the person must know that the code is not what it was.
        run.left.push(msg('left_code_stays'));
    }
}

/** The notes of one loop: the part to build, a round of fixes, or the one more round of an unfinished part. */
function notesOf(run: TeamRun, agent: PlannedAgent, spec: WorkSpec): string[] {
    const plan = run.plan as TeamPlan;
    const claims = run.ownership.claimsOf(agent.id);
    if (spec.fix) return [fixNote(agent, plan, claims, run.planDef(), spec.fix)];
    if (spec.completion) return [completionNote(agent, plan, claims, run.planDef(), spec.completion)];
    return [agentNote(agent, plan, claims, run.planDef()), ...(agent.kind === 'build' ? run.designNotes : [])];
}

/** One loop of a piece of work, settled: whether its part landed, and what of its part the app still lacks (null: nothing). */
async function workOnce(run: TeamRun, agent: PlannedAgent, row: AgentRow, spec: WorkSpec): Promise<{ landed: boolean; gaps: Gaps | null }> {
    const staged = agent.kind !== 'data';
    const { model, tier, missing } = await run.modelFor(agent);
    run.emit(row, { tier, tierMissing: missing });
    const modelBefore = agent.kind === 'data' ? await storedModel(run) : null;
    const code = agent.kind === 'code' ? await keepCode(run.input.appId, run.input.deps.codeFiles?.()).catch(() => null) : null;
    const tests = new Set<string>();
    const result = await runAgentLoop(run.host, {
        id: agent.id, kind: agent.kind, staged, model, message: spec.message, notes: notesOf(run, agent, spec),
        assignedScreens: agent.screens.flatMap(s => s.id ? [s.id] : []),
        send: run.sendOf(row, { toChat: false, staged, modelId: model.modelId, ...(agent.kind === 'tests' ? { saved: tests } : {}) }),
    });
    // "Finished" is held against what the part was given: a screen that is missing or empty is not finished.
    const found = !spec.fix && result.end === 'finished' ? assignmentGaps(agent, result.draft.def, run.codeBefore) : null;
    const gaps = found && hasGaps(found) ? found : null;
    const landed = await settle(run, row, result, { fix: !!spec.fix, agentId: agent.id, more: spec.more || gaps !== null });
    if (agent.kind === 'data') noteModel(run, modelBefore, await storedModel(run), landed);
    if (!landed && code) await codeBack(run, code);
    const saved = [...tests].filter(Boolean);
    if (!landed && saved.length) run.left.push(msg('left_tests_stay', { names: saved.join(', ') }));
    return { landed, gaps };
}

/**
 * Run one piece of work of a planned agent to its end, and settle it. True when its part landed.
 * An agent that says it is finished while a screen of its part is missing or empty gets ONE more
 * round with what is missing; after that it ends as not finished (`leaveUnfinished`).
 */
export async function plannedWork(run: TeamRun, agent: PlannedAgent, row: AgentRow, spec: WorkSpec): Promise<boolean> {
    const { landed, gaps } = await workOnce(run, agent, row, spec);
    // The one more round did not end well: what the first round built stays saved, and the part is not finished.
    if (spec.completion && !landed) return leaveUnfinished(run, agent, row, spec.completion, spec);
    if (!landed || !gaps) return landed;
    if (spec.completion || run.isStopped()) return leaveUnfinished(run, agent, row, gaps, spec);
    return plannedWork(run, agent, row, { message: `Finish your part of the app: ${agent.title}.`, more: spec.more, completion: gaps });
}

/**
 * An agent that still did not build all it was given after its one more round: not finished. What
 * it built is saved and the agents after it start on it; it acts on no finding of the checks any
 * more, and the person reads per screen what is missing (./runClosing.mts noteGaps).
 */
function leaveUnfinished(run: TeamRun, agent: PlannedAgent, row: AgentRow, gaps: Gaps, spec: WorkSpec): boolean {
    run.finished.delete(agent.id);
    if (run.isStopped()) {
        run.emit(row, { state: 'stopped', activity: null });
        return true;
    }
    run.unfinished.add(row.id);
    const what = [...gaps.screens.map((g) => g.name), ...gaps.code].join(', ');
    // A failed completion attempt already has a cause from settle(). The
    // planned-screen check reports the missing screens separately.
    const error = row.error ?? msg('why_incomplete', { what });
    run.emit(row, { state: spec.more ? 'working' : 'failed', error, activity: null });
    return true;
}
