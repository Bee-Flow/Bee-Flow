/**
 * The machine notes of a team run: what the coordinator and each agent are told about the run
 * they are in. They ride in the user message of the agent's turn, beside the draft state, like
 * every other note of the builder (usecases/ai/appStudioBuilder/promptAssembly.js); the system
 * prompt stays the builder's own, the same text for every agent.
 *
 * A note says what an agent may change. It does not enforce it: ./agentGate.mts does.
 * Pure: no database, no I/O.
 */

import { frameAppData } from '../../../../appStudio/builderPrompt/appDataFrame.mts';
import { claimLabel } from './ownership.mts';
import type { Claim } from './ownership.mts';
import type { AgentKind, PlannedAgent, TeamPlan } from './teamPlan.mts';
import type { Finding } from './checks.mts';
import type { Gaps } from './assignment.mts';
import type { TeamRequest } from './agentGate.mts';
import { ASK_FIRST_RULE, DESCRIBE_RULE, QUESTIONS_RULE, questionLimit } from '../workMode.mts';

export const TEAM_NOTE_PREFIX = '[TEAM RUN — machine-generated, not from the human user]';

const CLOSING = 'Do not call app_finalize and do not ask to publish: the run checks the whole app at the end and saves it.';

/** What the coordinator reads at the start of a run. */
export function coordinatorNote({ maxAgents, builderRun, approval = false, asks = null, everyday = false }: {
    maxAgents: number; builderRun: boolean; approval?: boolean;
    /** The coordinator may ask before it plans, in this work mode (one round of questions). */
    asks?: 'describe' | 'plan' | null;
    /** The person describes the app in their own words: everyday language, in the questions and the plan alike. */
    everyday?: boolean;
}): string {
    return [
        TEAM_NOTE_PREFIX,
        'You are the COORDINATOR of a run in which several agents can build this app at the same time. The person talks to you only.',
        'Decide first how large the request is.',
        '- A small change (a label, a few components, one screen, the look): make it yourself with your tools, without a plan.',
        `- Anything larger (a new app, several screens, new tables with the screens that use them): call app_plan_team ONCE, before you build anything.${maxAgents > 0 ? ` A run has at most ${maxAgents} agents.` : ''}`,
        approval
            ? 'When the plan is accepted it waits for the person: they start it, or ask you to change it. Nothing is built before their start, so build nothing in the turn in which you plan: end it with one or two sentences about the plan.'
            : 'When the plan is accepted, its screens exist (empty) and every part has its agent. You then set what belongs to the whole app: its name and icon, its look and its navigation. Do NOT fill the screens of the plan: their agents do that at the same time, once you stop.',
        asks ? `BEFORE YOU PLAN: ${ASK_FIRST_RULE} If something essential is unclear, ask ALL your questions in ONE app_ask_questions call (at most ${questionLimit(asks, false)}); you get one round of questions. Otherwise go straight to app_plan_team. ${QUESTIONS_RULE}` : null,
        everyday ? DESCRIBE_RULE : null,
        'In the plan, pick the model tier of every agent: "fast" for light, well-described work (sample rows, a few small edits), "thinking" for most building, "pro" (deep thinking) only for hard work such as complex code components or a tricky data model.',
        'You cannot change the data model, the code or the tests yourself: plan a data, code or tests part for that.',
        builderRun ? 'The person is a builder of this app, not its owner: code and tests are the owner\'s and are left out of the plan, and a change only the owner may make waits for the owner.' : null,
        CLOSING,
        'End with one or two sentences for the person, in the language they write in: what is being built and by whom. Never mention tools, ids or agents\' internal names.',
    ].filter((line) => line !== null).join('\n');
}

const KIND_LINES: Readonly<Record<Exclude<AgentKind, 'coordinator'>, string>> = Object.freeze({
    data: 'You build the DATA MODEL: the tables, their fields and relations, and a few sample rows. Every other agent starts when you are finished and builds on exactly what you made, so make every table and field the contract and the parts below name, with those names.',
    code: 'You write the CODE COMPONENTS of the app: declare each one, write its files and get its build to "ok". For new components you can include the TSX source with the declaration. Describe each prop, query and event payload for the agents placing them, who start when you are finished.',
    build: 'You build SCREENS: their sections and components, and the actions those screens use. For a full React page use app_code_screen with the id of your assigned empty page, the declared component, its values and action ids when that tool is enabled. The data model is finished: read it (app_get_data_model) and use its tables and field keys exactly as they are.',
    tests: 'You write and run the TESTS of the app. Everything you test is finished and saved: read it before you write a test.',
});

function otherParts(plan: TeamPlan, self: string): string[] {
    const lines = plan.agents.filter((a) => a.id !== self).map((a) => {
        const screens = a.screens.map((s) => `"${s.name}"${s.id ? ` (${s.id})` : ''}`).join(', ');
        return `- ${a.title}${screens ? `: screens ${screens}` : ''}`;
    });
    return lines.length ? ['THE OTHER PARTS of this run (not yours; refer to their screens by id, never build them):', ...lines] : [];
}

/** What the agent may change, in words. */
function ownList(agent: PlannedAgent, claims: readonly Claim[], def: unknown): string[] {
    const lines = claims.map((c) => `- ${claimLabel(c, def)}`);
    if (agent.kind === 'build') lines.push('- actions you make for your own screens (an action that does not exist yet becomes yours when you make it)');
    return lines;
}

function base(agent: PlannedAgent, plan: TeamPlan, claims: readonly Claim[], def: unknown): string[] {
    return [
        TEAM_NOTE_PREFIX,
        'You are ONE of several agents that build this app at the same time, each on its own part. A coordinator split the work and checks the whole at the end.',
        KIND_LINES[agent.kind],
        `YOUR PART: ${agent.title}`,
        agent.brief,
        'YOU MAY CHANGE ONLY:',
        ...ownList(agent, claims, def),
        'Everything else belongs to another agent or to the coordinator. A call that changes it is refused and nothing of that call is kept. When the app needs something outside your part, call app_ask_coordinator with what is needed and why, and go on with your own part.',
        ...(plan.contract ? ['THE CONTRACT every agent follows:', plan.contract] : []),
        ...otherParts(plan, agent.id),
    ];
}

/** What an agent reads when it starts on its part. */
export function agentNote(agent: PlannedAgent, plan: TeamPlan, claims: readonly Claim[], def: unknown): string {
    return [
        ...base(agent, plan, claims, def),
        agent.kind === 'data' || agent.kind === 'tests' ? null : 'Your work is saved in one go when your part is finished: the other agents do not see it before, and you do not see theirs. A report about a part that is not yours is for its owner: leave it.',
        CLOSING,
        'When your part is complete, stop calling tools and reply with ONE short paragraph: what you built, and the ids of the screens and actions other parts may refer to.',
    ].filter((line) => line !== null).join('\n');
}

function findingLine(f: Finding): string {
    if (f.check !== 'tests') return `- [${f.check}] ${f.text}`;
    return frameAppData('app_run_tests', JSON.stringify({ target: f.claim, problem: f.text, expect: f.expect }));
}

function points(findings: readonly Finding[], requests: readonly TeamRequest[]): string[] {
    const out: string[] = [];
    if (findings.length) out.push('THE CHECKS OF THE WHOLE APP FOUND THIS IN YOUR PART:', ...findings.map(findingLine));
    if (findings.some(f => f.check === 'tests')) out.push('Repair the affected behavior in your part. Keep the existing assertions. The team reruns the tests after your edit.');
    if (requests.length) out.push('OTHER AGENTS ASKED THIS ABOUT YOUR PART:', ...requests.map((r) => `- ${r.need}${r.part ? ` (${r.part})` : ''}`));
    return out;
}

/** What an agent reads when the checks of the whole app hand a failure back to it. */
export function fixNote(agent: PlannedAgent, plan: TeamPlan, claims: readonly Claim[], def: unknown, work: { findings: readonly Finding[]; requests: readonly TeamRequest[]; round: number }): string {
    return [
        ...base(agent, plan, claims, def),
        `Your part was built and saved. This is round ${work.round} of the checks of the whole app.`,
        ...points(work.findings, work.requests),
        'Fix exactly these points in your own part and change nothing else. A request you do not agree with: leave it and say why.',
        CLOSING,
        'Then reply with one sentence: what you fixed.',
    ].join('\n');
}

/** The lines of a note that say what of an agent's part the app does not have. */
export function gapLines(gaps: Gaps): string[] {
    const lines = gaps.screens.map((g) => (g.gap === 'missing'
        ? `- The screen "${g.name}"${g.screenId ? ` (${g.screenId})` : ''} does not exist. Only the coordinator adds a screen: call app_ask_coordinator to have it made, and say so in your reply.`
        : `- The screen "${g.name}"${g.screenId ? ` (${g.screenId})` : ''} has no components. Use the existing section id or create a section with app_add_section. Pass the section id as parentId to app_add_components, then add the actions the components use.`));
    if (gaps.code.length) lines.push(`- Your part places a code component, and none of your screens holds one. Placed on no screen yet: ${gaps.code.join(', ')}. Place the one your screens need with app_add_components (type "code_component").`);
    return lines;
}

/** What an agent reads when it said it was finished and its part is not: one more round, with what is missing. */
export function completionNote(agent: PlannedAgent, plan: TeamPlan, claims: readonly Claim[], def: unknown, gaps: Gaps): string {
    return [
        ...base(agent, plan, claims, def),
        'You said your part is finished, and what you built so far is saved. But the app does not yet have what your part was given:',
        ...gapLines(gaps),
        'Build exactly this now, in this round: it is your last. Read the screens first (app_get_draft) when you need their ids.',
        CLOSING,
        'Then reply with ONE short paragraph: what you built.',
    ].join('\n');
}

/** What the coordinator reads when the agents are done: the open points that are its own. */
export function coordinatorFixNote(work: { findings: readonly Finding[]; requests: readonly TeamRequest[]; round: number; ownTitles: (r: TeamRequest) => string }): string {
    const asked = work.requests.map((r) => `- ${work.ownTitles(r)} asks: ${r.need}${r.part ? ` (${r.part})` : ''}`);
    return [
        TEAM_NOTE_PREFIX,
        `You are the COORDINATOR. The agents of this run have built and saved their parts. This is round ${work.round} of the checks of the whole app.`,
        'The parts of the agents are theirs: a failure in one of them goes back to its agent, not to you. Yours are the app\'s own settings, the list of screens, and what no agent was given.',
        ...(work.findings.length ? ['THE CHECKS FOUND THIS IN YOUR PART:', ...work.findings.map(findingLine)] : []),
        ...(asked.length ? ['THE AGENTS ASKED THIS OF YOU:', ...asked] : []),
        'Handle what you can with your tools (a setting of the app, the navigation, a new screen and what is on it). What you cannot do yourself (the data model, code, tests): leave it; the person is told.',
        CLOSING,
        'Then reply with one sentence: what you settled.',
    ].join('\n');
}
