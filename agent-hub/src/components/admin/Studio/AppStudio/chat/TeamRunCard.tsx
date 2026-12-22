/**
 * One team run in the assistant's transcript: the coordinator's plan, a row per agent (what it
 * builds, what it waits for, what it is doing, how it ended), the checks of the whole app and,
 * at the end, the summary with what is left for the person.
 *
 * A plan that waits for the person's start shows two actions: start it, or change it (the person
 * then says in the message box what should be different, and the coordinator plans again).
 * Nothing is built before the start.
 *
 * The run rides on the assistant message it belongs to (hooks/appBuilderStream/team.ts): the
 * stream fills it while the agents work, the saved conversation hands it back after a reload.
 * The person stops a run with the composer's Stop: finished parts stay, unfinished parts are
 * left as they were.
 *
 * Every sentence the server sends about the run is a key with its values (why an agent did not
 * finish, what is left): it is said here, in the person's language.
 */
import { Check, CircleDashed, Loader2, Minus, Play, Square, TriangleAlert, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TeamAgentRow, TeamAgentState, TeamCheck, TeamMsg, TeamRunView } from '@/hooks/appBuilderStream/team';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { assistantText, containsSource, plainLine } from './conversationCopy';
import ApprovalNotice from './ApprovalNotice';
import { describeAppToolCall, verbFor } from './appToolCallDisplay';
import { AgentUsage, TeamProgress } from './TeamProgress';

const STATE_WORDS: Readonly<Record<TeamAgentState, { key: string; en: string }>> = {
    waiting: { key: 'studio_team.state_waiting', en: 'Waiting' },
    working: { key: 'studio_team.state_working', en: 'Working' },
    saving: { key: 'studio_team.state_saving', en: 'Saving' },
    done: { key: 'studio_team.state_done', en: 'Done' },
    failed: { key: 'studio_team.state_failed', en: 'Not finished' },
    stopped: { key: 'studio_team.state_stopped', en: 'Stopped' },
    skipped: { key: 'studio_team.state_skipped', en: 'Not started' },
};

const KIND_WORDS: Readonly<Record<TeamAgentRow['kind'], { key: string; en: string }>> = {
    coordinator: { key: 'studio_team.kind_coordinator', en: 'Coordinator' },
    data: { key: 'studio_team.kind_data', en: 'Data model' },
    code: { key: 'studio_conversation.team_parts', en: 'Custom components' },
    build: { key: 'studio_team.kind_build', en: 'Screens' },
    tests: { key: 'studio_team.kind_tests', en: 'Tests' },
};

/** The tier an agent works on, as the label beside its name; `deep_thinking` is the deep thinking tier's other key. */
const TIER_WORDS: Readonly<Record<string, { key: string; en: string }>> = {
    fast: { key: 'studio_team.tier_fast', en: 'Fast' },
    thinking: { key: 'studio_team.tier_thinking', en: 'Think' },
    pro: { key: 'studio_team.tier_pro', en: 'Deep Thinking' },
    deep_thinking: { key: 'studio_team.tier_pro', en: 'Deep Thinking' },
};

const CHECK_WORDS: Readonly<Record<TeamCheck['id'], { key: string; en: string }>> = {
    validation: { key: 'studio_team.check_validation', en: 'App structure' },
    planned_screens: { key: 'studio_team.check_planned_screens', en: 'Planned screens' },
    dry_run: { key: 'studio_team.check_dry_run', en: 'Data check' },
    code_build: { key: 'studio_conversation.team_check', en: 'Component check' },
    tests: { key: 'studio_team.check_tests', en: 'Tests' },
};

const SKIPPED_WORDS: Readonly<Record<NonNullable<TeamCheck['reason']>, { key: string; en: string }>> = {
    owner: { key: 'studio_team.check_skipped_owner', en: 'The owner runs this' },
    none: { key: 'studio_team.check_skipped_none', en: 'Nothing to check' },
    error: { key: 'studio_team.check_skipped_error', en: 'Could not run' },
};

/** The glyph of a state and the colour of its line: a colour on the glyph, never on a surface. */
const STATE_MARKS: Readonly<Record<TeamAgentState, { Icon: LucideIcon; tone: string; spin?: boolean }>> = {
    waiting: { Icon: CircleDashed, tone: 'text-[var(--text-tertiary)]' },
    working: { Icon: Loader2, tone: 'text-[var(--editor-accent,var(--accent-primary))]', spin: true },
    saving: { Icon: Loader2, tone: 'text-[var(--editor-accent,var(--accent-primary))]', spin: true },
    done: { Icon: Check, tone: 'text-[var(--success)]' },
    failed: { Icon: TriangleAlert, tone: 'text-[var(--warning)]' },
    stopped: { Icon: Square, tone: 'text-[var(--text-tertiary)]' },
    skipped: { Icon: Minus, tone: 'text-[var(--text-tertiary)]' },
};

const UNFINISHED: readonly TeamAgentState[] = ['waiting', 'working', 'saving'];

const EVERYDAY_WORDS: Readonly<Record<string, { key: string; en: string }>> = {
    'studio_team.kind_code': { key: 'studio_conversation.team_parts', en: 'Custom components' },
    'studio_team.why_model': { key: 'studio_conversation.team_error', en: 'the assistant stopped responding' },
    'studio_team.left_code_back': { key: 'studio_conversation.team_restored', en: 'The team couldn’t finish the custom components. The previous versions were restored.' },
    'studio_team.left_code_off': { key: 'studio_conversation.team_disabled', en: 'Custom components are turned off here. The team left them out.' },
    'studio_team.left_code_owner': { key: 'studio_conversation.team_owner', en: 'Only the owner can change custom components. The team left them out.' },
    'studio_team.left_code_stays': { key: 'studio_conversation.team_restore_failed', en: 'The team couldn’t restore unfinished components. Ask the owner to review them before publishing.' },
    'studio_team.left_code_unplaced': { key: 'studio_conversation.team_unplaced', en: 'The team made a custom component that isn’t on a screen yet.' },
};

/** A sentence of the run in the person's language; a value that is a sentence itself is said first. */
function sayMsg(t: TranslateFn, message: TeamMsg): string {
    const vars: Record<string, string | number> = {};
    for (const [name, value] of Object.entries(message.vars ?? {})) vars[name] = typeof value === 'object' ? sayMsg(t, value) : value;
    const alternate = Object.hasOwn(EVERYDAY_WORDS, message.key) ? EVERYDAY_WORDS[message.key] : undefined;
    if (alternate) return t(alternate.key, alternate.en, vars);
    const fallback = t('studio_conversation.team_problem', 'The assistant couldn’t finish this part.');
    return plainLine(t(message.key, fallback, vars)) || fallback;
}

/**
 * The name a row shows: a part by the title its plan gave it (the model wrote it in the person's
 * language), the coordinator and the agents of one kind (data, code, tests) by their kind.
 */
function agentTitle(agent: Pick<TeamAgentRow, 'kind' | 'title' | 'id'>, t: TranslateFn): string {
    const name = agent.kind === 'build' && agent.title !== agent.id && plainLine(agent.title);
    return name || t(KIND_WORDS[agent.kind].key, KIND_WORDS[agent.kind].en);
}

/**
 * The state a row shows. A run that ended without a summary was stopped (the person's Stop closes
 * the stream, or the connection dropped): an agent the stream left waiting or at work did not
 * finish. The agents of a plan that waits for its start are simply waiting.
 */
function shownState(state: TeamAgentState, run: { live: boolean; ended: boolean; planned: boolean }): TeamAgentState {
    return !run.live && !run.ended && !run.planned && UNFINISHED.includes(state) ? 'stopped' : state;
}

interface RowProps {
    agent: TeamAgentRow;
    run: { live: boolean; ended: boolean; planned: boolean };
    /** The titles of the agents this one waits for. */
    waitsFor: string[];
    t: TranslateFn;
}

/** The tier an agent works on, beside its name; the coordinator works on the person's own and shows none. */
function TierLabel({ agent, t }: { agent: TeamAgentRow; t: TranslateFn }) {
    const words = agent.tier && agent.kind !== 'coordinator' ? TIER_WORDS[agent.tier] : undefined;
    return words ? <span className="text-[11px] text-[var(--text-tertiary)]" data-testid="team-agent-tier">{t(words.key, words.en)}</span> : null;
}

/** The tier the operator set for every agent, or the tiers the coordinator picked, that cannot be used here. */
function missingTiers(run: TeamRunView): string | null {
    if (run.agentTierMissing) return run.agentTierMissing;
    return [...new Set(run.agents.map((agent) => agent.tierMissing).filter((name): name is string => !!name))].join(', ') || null;
}

function activityLabel(agent: TeamAgentRow, t: TranslateFn) {
    if (agent.waitingForModel) return t('studio_team.waiting_for_model', 'Waiting for the AI service. This part will resume automatically.');
    const step = agent.activityStep;
    if (!step) return plainLine(agent.activity);
    // The row never receives arguments, so it cannot infer a rename from
    // app_set_meta or describe the contents of an unrecognised operation.
    if (step.ok && (step.name === 'app_set_meta' || !verbFor(step.name))) {
        return t('studio_team.steps', 'Steps: {count}', { count: agent.steps });
    }
    return describeAppToolCall(step, t).title;
}

function AgentRow({ agent, run, waitsFor, t }: RowProps) {
    const shown = shownState(agent.state, run);
    const mark = STATE_MARKS[shown];
    const state = STATE_WORDS[shown];
    const kind = KIND_WORDS[agent.kind];
    const spinning = !!mark.spin && run.live;
    const screens = agent.screens.map(plainLine).filter(Boolean);
    const activity = run.live && shown === 'working' ? activityLabel(agent, t) : '';
    return (
        <li className="studio-agent-row flex items-start gap-2 py-2" data-testid="team-agent-row" data-agent-state={shown}>
            <mark.Icon size={13} aria-hidden="true" className={`mt-0.5 shrink-0 ${mark.tone} ${spinning ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-[var(--text-primary)]">{agentTitle(agent, t)}</span>
                    {agent.kind === 'build' ? <span className="text-[11px] text-[var(--text-tertiary)]">{t(kind.key, kind.en)}</span> : null}
                    <TierLabel agent={agent} t={t} />
                    <span className={`ml-auto text-[11px] ${mark.tone}`}>{t(state.key, state.en)}</span>
                </div>
                {screens.length ? (
                    <div className="text-xs text-[var(--text-tertiary)]">{t('studio_team.screens', 'Screens: {names}', { names: screens.join(', ') })}</div>
                ) : null}
                {waitsFor.length && UNFINISHED.includes(shown) ? (
                    <div className="text-xs text-[var(--text-tertiary)]">{t('studio_team.waits_for', 'Waits for: {names}', { names: waitsFor.join(', ') })}</div>
                ) : null}
                {activity ? (
                    <div className="text-xs text-[var(--text-secondary)]">{activity}</div>
                ) : null}
                <AgentUsage agent={agent} />
                {agent.steps > 0 && shown !== 'working' ? (
                    <div className="text-[11px] text-[var(--text-tertiary)]">{t('studio_team.steps', 'Steps: {count}', { count: agent.steps })}</div>
                ) : null}
                {agent.error ? <div className="text-[11px] text-[var(--text-secondary)]">{sayMsg(t, agent.error)}</div> : null}
            </div>
        </li>
    );
}

function checkWord(check: TeamCheck, t: TranslateFn): string {
    if (check.status === 'ok') return t('studio_team.check_ok', 'Passed');
    if (check.status === 'failed' && check.id === 'planned_screens') {
        return t('studio_team.check_empty_screens', '{count} empty or missing', { count: check.count });
    }
    if (check.status === 'failed') return t('studio_team.check_failed', 'Problems: {count}', { count: check.count });
    const why = SKIPPED_WORDS[check.reason ?? 'none'];
    return t(why.key, why.en);
}

function Checks({ checks, t }: { checks: TeamCheck[]; t: TranslateFn }) {
    if (!checks.length) return null;
    return (
        <Block title={t('studio_team.card_checks', 'Checks of the whole app')}>
            <ul className="flex flex-col" data-testid="team-checks">
                {checks.map((check) => (
                    <li key={check.id} className="flex items-baseline justify-between gap-2 py-0.5">
                        <span className="text-[var(--text-secondary)]">{t(CHECK_WORDS[check.id].key, CHECK_WORDS[check.id].en)}</span>
                        <span className={`text-[11px] ${check.status === 'failed' ? 'text-[var(--warning)]' : check.status === 'ok' ? 'text-[var(--success)]' : 'text-[var(--text-tertiary)]'}`}>{checkWord(check, t)}</span>
                    </li>
                ))}
            </ul>
        </Block>
    );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section className="mt-2 border-t border-[var(--border-default)] pt-2">
            <h4 className="mb-0.5 text-xs font-medium text-[var(--text-secondary)]">{title}</h4>
            {children}
        </section>
    );
}

function RunDetails({ run, t }: { run: TeamRunView; t: TranslateFn }) {
    const result = run.result;
    if (!result) return null;
    const lines = [
        result.agents ? t('studio_team.card_result', '{finished} of {agents} agents finished', { finished: result.finished, agents: result.agents }) : null,
        result.rounds ? t('studio_team.card_rounds', 'Rounds of fixes: {rounds}', { rounds: result.rounds }) : null,
        result.waitsForOwner ? t('studio_team.card_waits_owner', 'Waiting for the owner: {count}', { count: result.waitsForOwner }) : null,
        run.tokens ? t('studio_team.card_tokens', 'Tokens used: {tokens}', { tokens: run.tokens.toLocaleString() }) : null,
    ].filter((line): line is string => !!line);
    return <p className="mt-2 text-xs text-[var(--text-secondary)]" data-testid="team-result">{lines.join(' · ')}</p>;
}

function Result({ run, t }: { run: TeamRunView; t: TranslateFn }) {
    const result = run.result;
    if (!result) return null;
    const left = [...new Set(result.left.map(item => sayMsg(t, item)))];
    return (
        <>
            <p className="font-medium text-[var(--text-primary)]">
                {result.finalized ? t('studio_team.card_saved', 'The app is saved.') : t('studio_team.card_not_saved', 'The app was not saved as finished.')}
            </p>
            {left.length ? (
                <Block title={t('studio_team.card_left', 'Left for you')}>
                    <ul className="flex list-disc flex-col gap-0.5 pl-4 text-[var(--text-secondary)]" data-testid="team-left">
                        {left.map(line => <li key={line}>{line}</li>)}
                    </ul>
                </Block>
            ) : null}
        </>
    );
}

interface WaitingProps {
    agents: number;
    disabled: boolean;
    onStart: () => void;
    onChange: () => void;
    t: TranslateFn;
}

/** The plan waits for the person: how many agents it takes, and the two things they can do with it. */
function WaitingPlan({ agents, disabled, onStart, onChange, t }: WaitingProps) {
    return (
        <div className="mt-2 border-t border-[var(--border-default)] pt-2" data-testid="team-plan-waiting">
            <p className="text-[var(--text-secondary)]">
                {t('studio_team.card_waiting', 'This plan waits for you. Nothing is built before you start it.')}
                {' '}
                {t('studio_team.card_agent_count', 'Agents: {count}', { count: agents })}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                    type="button" onClick={onStart} disabled={disabled} data-testid="team-plan-start"
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2.5 py-1 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)] disabled:opacity-40"
                >
                    <Play size={12} aria-hidden="true" />
                    {t('studio_team.start', 'Start')}
                </button>
                <button
                    type="button" onClick={onChange} disabled={disabled} data-testid="team-plan-change"
                    className="rounded-md px-2.5 py-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-tertiary)] disabled:opacity-40"
                >
                    {t('studio_team.change', 'Change the plan')}
                </button>
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">{t('studio_conversation.team_change', 'Tell me what you’d like to change and I’ll update the plan.')}</p>
        </div>
    );
}

export interface TeamRunCardProps {
    run: TeamRunView;
    /** The stream of this run is open. */
    running?: boolean;
    /** This card's plan is the one that waits for the person's start now. */
    waiting?: boolean;
    /** Another turn is busy: the plan cannot be started right now. */
    busy?: boolean;
    onStartPlan?: ((planId: string) => void) | null;
    onChangePlan?: (() => void) | null;
}

function TeamStatus({ run, live, t }: { run: TeamRunView; live: boolean; t: TranslateFn }) {
    const failed = run.agents.some(a => a.state === 'failed') || run.checks.some(c => c.status === 'failed' || c.reason === 'error');
    const stopped = !live && !run.awaiting && (!run.result || run.result.stopped);
    const testsOpen = run.result && run.checks.some(c => c.id === 'tests' && c.status === 'failed');
    if (stopped || failed) return (
        <p role="alert" className="flex items-start gap-1.5 text-[var(--ui-warning)]">
            <TriangleAlert size={15} aria-hidden className="mt-0.5 shrink-0" />
            {stopped ? t('studio_conversation.team_stopped', 'The team stopped before finishing.')
                : testsOpen ? t('studio_conversation.team_tests_open', 'Some tests failed. Open Tests to see what needs fixing.')
                : t('studio_conversation.team_issue', 'Some work needs attention. Review the team activity below.')}
        </p>
    );
    return live ? (
        <p role="status" className="flex items-start gap-1.5">
            <Loader2 aria-hidden size={15} className="mt-0.5 shrink-0 motion-safe:animate-spin" />
            {t('studio_conversation.team_busy', 'The team is working on your app. Stopping keeps completed work.')}
        </p>
    ) : null;
}

interface TeamDetailsProps {
    run: TeamRunView;
    t: TranslateFn;
    live: boolean;
    waiting: boolean;
    plan: string;
}

function TeamDetails({ run, live, waiting, plan, t }: TeamDetailsProps) {
    const state = { live, ended: !!run.result, planned: !!run.awaiting };
    const titles = new Map(run.agents.map((agent) => [agent.id, agentTitle(agent, t)]));
    const tierMissing = plainLine(missingTiers(run));
    return (
        <details className="text-xs leading-5" open={live || (!!run.awaiting && waiting)}>
            <summary className="min-h-8 cursor-pointer py-1.5 font-medium">
                <Users size={14} className="mr-1 inline-block" aria-hidden />
                {t('studio_conversation.team_details', 'Team activity')}
            </summary>
            {plan && run.result && <p data-testid="team-plan">{plan}</p>}
            <ul className="flex flex-col" aria-label={t('studio_team.card_agents', 'Agents')}>
                {run.agents.map((agent) => (
                    <AgentRow key={agent.id} agent={agent} run={state} t={t} waitsFor={agent.after.map((id) => titles.get(id)).filter((title): title is string => !!title)} />
                ))}
            </ul>
            {tierMissing ? (
                <p className="mt-1 text-[11px] text-[var(--text-tertiary)]" data-testid="team-tier-missing">
                    {t('studio_team.tier_missing', 'The tier set for the agents ({tier}) cannot be used here, so they work on your tier.', { tier: tierMissing })}
                </p>
            ) : null}
            <Checks checks={run.checks} t={t} />
            <RunDetails run={run} t={t} />
        </details>
    );
}

function unclearPlan(run: TeamRunView) {
    return containsSource(run.plan) || run.agents.some(agent => containsSource(agent.title) || agent.screens.some(containsSource));
}

function TeamApproval({ run, waiting, busy = false, onStartPlan, onChangePlan }: TeamRunCardProps) {
    const { t } = useTranslation();
    const id = run.awaiting;
    if (!id || !waiting || !onStartPlan || !onChangePlan) return null;
    const builders = run.agents.filter(agent => agent.kind !== 'coordinator').length;
    return <WaitingPlan agents={builders} disabled={busy} onStart={() => onStartPlan(id)} onChange={onChangePlan} t={t} />;
}

export default function TeamRunCard(props: TeamRunCardProps) {
    const { run, running = false, waiting = false, busy = false, onChangePlan } = props;
    const { t } = useTranslation();
    if (waiting && onChangePlan && unclearPlan(run)) return <ApprovalNotice disabled={busy} discuss={onChangePlan} />;
    const live = running && !run.result && !run.awaiting;
    const plan = assistantText(run.plan);
    return (
        <div className="studio-team-card w-full space-y-3 text-[13px] leading-5 text-[var(--text-secondary)]" data-testid="team-run-card">
            {plan && !run.result && <p data-testid="team-plan">{plan}</p>}
            <Result run={run} t={t} />
            <TeamStatus run={run} live={live} t={t} />
            <TeamProgress run={run} />
            <TeamDetails run={run} t={t} live={live} waiting={waiting} plan={plan} />
            <TeamApproval {...props} />
        </div>
    );
}
