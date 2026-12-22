/**
 * How a team run ends, once its agents have landed (the run is ./teamRun.mts):
 *
 *   integrate   check the whole app (./checks.mts) and hand each failure back to the agent that
 *               owns the failing part, round after round, until it holds or a limit is reached.
 *               Nothing is checked once the run was stopped or lost the app to another run.
 *   finalize    save the app as finished when the checks hold
 *   summarize   one report: who built what, what the checks said, what is left for the person
 *   say         that report in the person's language, in the chat and in the saved reply
 */

import { COORDINATOR } from './ownership.mts';
import { runAgentLoop } from './agentLoop.mts';
import { runInOrder } from './schedule.mts';
import { runChecks, sameFindings } from './checks.mts';
import { planGaps } from './assignment.mts';
import type { Finding } from './checks.mts';
import { coordinatorFixNote } from './teamNotes.mts';
import { mayWrite, settle, tellHeld } from './runSaving.mts';
import { plannedWork } from './agentWork.mts';
import type { AgentDraft, TeamRequest } from './agentGate.mts';
import type { HeldForOwner } from '../builderSaves.mts';
import { draftEvent } from '../draftEvent.mts';
import { agentName, msg, sayMsg } from './runMsg.mts';
import type { Msg } from './runMsg.mts';
import type { AgentRow, TeamSummary } from './runTypes.mts';
import type { TeamRun } from './teamRun.mts';

type Obj = Record<string, unknown>;
/** The open points of one agent: the failures in its part and what others asked about it. */
type Work = { findings: Finding[]; requests: TeamRequest[] };

const FIRST_FAILURES = 8;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The open points per agent that can still act on them: a failure in its part, a request about it. */
function openWork(run: TeamRun, findings: readonly Finding[]): Map<string, Work> {
    const work = new Map<string, Work>();
    const of = (id: string) => work.get(id) ?? work.set(id, { findings: [], requests: [] }).get(id) as Work;
    const canAct = (id: string): boolean => id === COORDINATOR || run.finished.has(id);
    for (const f of findings) {
        if (f.unavailable) continue;
        const owner = run.ownership.ownerOf(f.claim) ?? COORDINATOR;
        if (canAct(owner)) of(owner).findings.push(f);
    }
    for (const r of run.requests.splice(0)) {
        const owner = r.claim ? run.ownership.ownerOf(r.claim) ?? COORDINATOR : COORDINATOR;
        if (owner !== r.from && canAct(owner)) of(owner).requests.push(r);
    }
    return work;
}

async function fix(run: TeamRun, agentId: string, work: Work, round: number): Promise<boolean> {
    const row = run.rowOf(agentId) as AgentRow;
    const planned = run.plan?.agents.find((a) => a.id === agentId);
    if (planned) {
        run.emit(row, { state: 'working', kind: planned.kind, title: planned.title });
        // A fix is the agent's own work: it runs on the agent's tier, with what its kind leaves behind when it fails.
        return plannedWork(run, planned, row, { message: `Fix what the checks found in your part: ${planned.title}.`, fix: { ...work, round } });
    }
    run.emit(row, { state: 'working' });
    const model = run.input.model;
    const result = await runAgentLoop(run.host, {
        id: agentId, kind: 'coordinator', staged: true, model, message: 'Settle the open points of this run.',
        notes: [coordinatorFixNote({ ...work, round, ownTitles: (r) => run.titleOf(r.from) })],
        send: run.sendOf(row, { toChat: false, staged: true, modelId: model.modelId }),
    });
    return settle(run, row, result, { fix: true });
}

/**
 * One round of fixes. The data model agent first and alone: a field it renames is followed
 * through every screen and action by the save of the data model itself, so nobody else may have
 * unsaved work then, and the others start on what it saved (their notes carry the contract as it
 * is after its change). After it the others side by side; the work of one agent one after the other.
 */
async function fixRound(run: TeamRun, work: Map<string, Work>, round: number): Promise<void> {
    const kindOf = (id: string) => run.plan?.agents.find((a) => a.id === id)?.kind;
    const rowIdOf = (id: string): string => run.rowOf(id)?.id ?? id;
    for (const id of [...work.keys()].filter((k) => kindOf(k) === 'data')) {
        if (!run.isStopped()) await fix(run, id, work.get(id) as Work, round);
    }
    const byRow = new Map<string, string[]>();
    for (const id of [...work.keys()].filter((k) => kindOf(k) !== 'data')) byRow.set(rowIdOf(id), [...(byRow.get(rowIdOf(id)) ?? []), id]);
    await runInOrder([...byRow.keys()].map((id) => ({ id, after: [] as string[] })), {
        parallel: run.input.limits.parallel,
        run: async (item) => {
            let all = true;
            for (const id of byRow.get(item.id) ?? []) all = (run.isStopped() ? false : await fix(run, id, work.get(id) as Work, round)) && all;
            return all;
        },
        stopped: () => run.isStopped(),
        skipped: () => undefined,
    });
}

/** Check the whole app; hand failures back to the agents that own them, round after round, until it holds or a limit is reached. */
export async function integrate(run: TeamRun): Promise<void> {
    let previous: Finding[] | null = null;
    for (let round = 1; ; round += 1) {
        // A stopped run, or one that lost the app to another run, checks nothing more: the checks run tests and count rows.
        if (!(await mayWrite(run))) return;
        const draft = await run.personDraft();
        if (!draft) return;
        const outcome = await runChecks({ draft, builderRun: run.input.role === 'builder', apply: run.apply, plan: run.plan });
        run.checks = outcome.checks;
        run.findings = outcome.findings;
        run.input.send('team_checks', { round: round - 1, checks: outcome.checks });
        const asked = run.requests.length > 0;
        const work = openWork(run, outcome.findings);
        const maxRounds = run.input.limits.fixRounds;
        if (!work.size || run.isStopped() || (maxRounds > 0 && round > maxRounds)) return;
        // The same failures as last round and nothing new asked: another round would change nothing.
        if (previous && !asked && sameFindings(previous, outcome.findings)) return;
        previous = outcome.findings;
        run.rounds = round;
        await fixRound(run, work, round);
    }
}

/** Save the app as finished (its name, the empty default screen) when the checks hold; a builder's change may wait for the owner. */
export async function finalize(run: TeamRun, proseParts: string[]): Promise<{ finalized: boolean; draft: AgentDraft | null }> {
    const draft = await run.personDraft();
    if (!draft || run.isStopped() || run.checks.some((c) => c.id === 'validation' && c.status !== 'ok')) return { finalized: false, draft };
    const out = await run.apply('app_finalize', {}, draft);
    const held = Array.isArray(draft._heldForOwner) ? draft._heldForOwner as HeldForOwner[] : [];
    draft._heldForOwner = [];
    await tellHeld(run, held, proseParts);
    const finalized = isObj(out) && out.finalized === true;
    if (finalized) run.input.send('draft', { ...(await draftEvent(draft)), landed: COORDINATOR });
    return { finalized, draft };
}

// ── The summary ──────────────────────────────────────────────────────

/**
 * What the plan gave the agents and the app does not have at the end, for the person: one sentence
 * per planned screen that is missing or empty, and per code component of this run that no screen holds.
 */
export function noteGaps(run: TeamRun, def: unknown): void {
    if (!run.plan) return;
    const gaps = planGaps(run.plan, def, run.codeBefore);
    for (const g of gaps.screens) run.left.push(msg(g.gap === 'missing' ? 'left_screen_missing' : 'left_screen_empty', { screen: g.name }));
    for (const name of gaps.code) run.left.push(msg('left_code_unplaced', { name }));
}

export function summarize(run: TeamRun, finalized: boolean): TeamSummary {
    const agents = [...run.rows.values()].filter((r) => r.id !== COORDINATOR);
    const left = [...run.left, ...run.failedFixes.values()];
    const failedRows = new Set([...run.failedFixes.keys()].map(id => run.rowOf(id)?.id));
    // An agent that did not build all it was given: the sentences per screen say what is missing.
    for (const r of agents.filter((a) => (a.state === 'failed' || a.state === 'skipped') && !run.unfinished.has(a.id) && !failedRows.has(a.id))) left.push(msg('left_agent_failed', { agent: agentName(r), reason: r.error ?? '' }));
    // The planned screens have a sentence each (noteGaps); the other findings are listed here.
    const rest = run.findings.filter((f) => f.check !== 'planned_screens');
    if (rest.length) left.push(msg('left_checks', { count: rest.length, first: rest.slice(0, FIRST_FAILURES).map((f) => f.text).join(' | ').slice(0, 900) }));
    return {
        runId: run.runId, agents: agents.length, finished: agents.filter((a) => a.state === 'done').length,
        failed: agents.filter((a) => a.state === 'failed' || a.state === 'skipped').length, stopped: run.stoppedBy,
        checks: run.checks, rounds: run.rounds, waitsForOwner: run.waitsForOwner, left, tokens: run.budget.used().tokens, finalized,
    };
}

/** A successful structural check is not evidence that saved tests ran.
 * State exactly which coverage the person still has to arrange. */
function checkLines(checks: TeamSummary['checks'], findings: number): Msg[] {
    const lines: Msg[] = [];
    const failed = checks.filter(c => c.status === 'failed').length;
    const skipped = checks.filter(c => c.status === 'skipped');
    if (failed) lines.push(msg('line_checks_open', { count: Math.max(failed, findings) }));
    else if (checks.some(c => c.status === 'ok')) lines.push(msg(skipped.length ? 'line_checks_ran' : 'line_checks_ok'));
    if (skipped.some(c => c.reason === 'error')) lines.push(msg('line_checks_missed'));
    const tests = skipped.find(c => c.id === 'tests');
    if (tests?.reason === 'none') lines.push(msg('line_tests_none'));
    if (tests?.reason === 'owner') lines.push(msg('line_tests_owner'));
    else if (skipped.some(c => c.reason === 'owner')) lines.push(msg('line_checks_owner'));
    return lines;
}

/** The summary in the person's language, in the chat and in the reply that is saved. */
export async function say(run: TeamRun, summary: TeamSummary, proseParts: string[]): Promise<void> {
    const lines: Msg[] = [];
    if (summary.agents) lines.push(msg('line_agents', { agents: summary.agents, finished: summary.finished }));
    if (summary.stopped) lines.push(msg(summary.stopped === 'person' ? 'line_stopped_person' : 'line_stopped_budget'));
    lines.push(...checkLines(summary.checks, run.findings.length));
    if (summary.waitsForOwner) lines.push(msg('line_waits_owner', { count: summary.waitsForOwner }));
    for (const item of summary.left) lines.push(item);
    const said: string[] = [];
    for (const line of lines) said.push(await sayMsg(run.input.locale, line));
    const content = said.join('\n\n');
    if (!content) return;
    run.input.send('message', { content });
    proseParts.push(content);
}
