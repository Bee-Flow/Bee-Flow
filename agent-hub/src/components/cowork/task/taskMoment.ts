/**
 * What an assignment is at right now: the ONE answer its whole page shows. For every moment there is exactly one line
 * Bee says above the orb and one clear next step (`primary`), with a few quiet ones beside it (`more`). It is worked
 * out from what the server says (the item, its steps, the job that makes them, their test, what waits, its runs, the
 * change that is ready) and never from how a press ended a while ago. Pure: no fetching, no React.
 *
 * What was just done on this screen counts only while nothing newer happened (`here`, ./useTaskFacts.ts). The status
 * word beside the line is ../coworkTaskStatus.ts, from the same facts.
 */
import type { CoworkItem, CoworkRun } from '@/api/cowork.types';
import type { PlanState, PlanTryState } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { fixTitle } from '../CoworkNeedFix';
import { causeWords, otherWaysThanMaking } from '../CoworkNeedSetup';
import { aboutLastRun, connectionMessage, type NeedCardData } from '../coworkNeedsModel';
import { midSentence } from '../coworkFormat';
import { whenLine } from '../coworkOverviewModel';
import { pausedByOwner, startsByItself, type TaskWork } from '../coworkTaskStatus';
import type { OrbView } from './CoworkTaskOrb';
import { triedResultOf } from './CoworkTaskTested';
import { nextInSentence, runFailed, runLine, runMarkdown, runStatus } from './coworkTaskModel';
import { keptVerdict, plainProblem, stoppedAt, testFailed, testStopped } from './tryVerdict';

/** What something is on the go with. */
export type LiveKind = TaskWork | 'running' | 'starting';

export type MomentKind = LiveKind
    | 'asking' | 'unknown' | 'change_ready' | 'pending' | 'stale' | 'make_failed' | 'test_not_started' | 'test_failed' | 'test_passed'
    | 'sign_in' | 'send' | 'review' | 'setup' | 'not_made' | 'fix' | 'repair' | 'colleague' | 'first_test' | 'approve'
    | 'choose_time' | 'budget' | 'paused' | 'failed' | 'waits' | 'stopped' | 'scheduled' | 'result' | 'ready';

/** One thing to do next: open a part of the assignment, or do it right there. */
export type MomentAction = { label: string } & (
    | { do: 'open'; view: OrbView }
    | { do: 'stop' | 'retry' | 'save' | 'test' | 'make' | 'run' | 'resume' | 'fix_wiring' | 'sign_in' | 'ask' }
);

export interface TaskMoment {
    kind: MomentKind;
    message: string;
    primary: MomentAction | null;
    more: MomentAction[];
    /** What Bee is asked to fix, where that says more than the line. */
    about?: string;
    /** A short account of what was checked, from the recorded run. */
    evidence?: string;
}

export interface MomentFacts {
    item: CoworkItem;
    plan?: PlanState;
    /** The steps could not be read: nothing is said about them, and nothing of them is changed. */
    planFailed?: boolean;
    latest: CoworkRun | null;
    live?: LiveKind | null;
    /** What waits, most urgent first. */
    needs?: readonly NeedCardData[];
    /** A change its owner asked for is tested and waits for their yes. */
    change?: boolean;
    /** What Bee was told and is not saved yet: saving it makes the steps again ('test'), or only keeps it ('save'). */
    pending?: 'test' | 'save' | null;
    /** What Bee is busy with in the conversation. */
    asking?: 'thinking' | 'saving' | 'applying' | 'discarding' | null;
    /** The test of exactly the steps on screen that failed, step by step, whenever and wherever it was made. */
    failedTest?: PlanTryState | null;
    /** How what this screen just did ended, while nothing newer happened. */
    here?: { tryState?: PlanTryState | null; testError?: string | null; makeError?: string | null; followedMaking?: boolean };
    locale?: string;
    t: TranslateFn;
}

const short = (text: string, max = 200) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const after = (a: string | null | undefined, b: string | null | undefined) => Date.parse(a ?? '') > Date.parse(b ?? '');
const open = (view: OrbView, label: string): MomentAction => ({ do: 'open', view, label });

/** There is a finished result to read: never of a run that waits for a decision. */
export function hasOutput(latest: CoworkRun | null): boolean {
    return !!latest && latest.producedOutput !== false && runStatus(latest) !== 'needs' && !!runMarkdown(latest);
}

const resultLink = (f: MomentFacts): MomentAction[] => (hasOutput(f.latest) ? [open('result', f.t('cowork_task.orb.open_result', 'Open result'))] : []);
const say = (f: MomentFacts, kind: MomentKind, message: string, primary: MomentAction | null = null, more: MomentAction[] = resultLink(f)): TaskMoment => ({ kind, message, primary, more });
const makeAgain = (f: MomentFacts): MomentAction => ({ do: 'make', label: f.t('cowork_task.moment.make_again', 'Make the steps again') });

type Rule = (f: MomentFacts) => TaskMoment | null;

const ASKING = {
    thinking: ['cowork_task.orb.thinking', 'I’m looking into that.'],
    saving: ['cowork_task.moment.saving', 'Saving that.'],
    applying: ['cowork_home.activity.applying', 'Applying your change…'],
    discarding: ['cowork_home.activity.discarding', 'Discarding the proposal…'],
} as const;

const asking: Rule = (f) => {
    if (!f.asking || f.live) return null;
    const [key, en] = ASKING[f.asking];
    return say(f, 'asking', f.t(key, en), null, []);
};

const LIVE = {
    making: ['cowork_task.moment.making', 'I’m making the steps and test them once. Nothing is sent.'],
    changing: ['cowork_home.activity.proposal', 'Preparing and testing your change…'],
    testing: ['cowork_task.moment.testing', 'I’m testing the steps once. Nothing is changed or sent.'],
    running: ['cowork_task.live.working', 'Working on it'],
    starting: ['cowork_task.moment.starting', 'It starts in a moment. The result appears here.'],
    stopping: ['cowork_task.moment.stopping', 'I’m stopping it.'],
} as const;

/** Nothing of it runs yet, or it is being stopped already: there is nothing to stop. */
const NO_STOP: ReadonlySet<LiveKind> = new Set<LiveKind>(['starting', 'stopping']);

const live: Rule = (f) => {
    if (!f.live) return null;
    const [key, en] = LIVE[f.live];
    return say(f, f.live, f.t(key, en), NO_STOP.has(f.live) ? null : { do: 'stop', label: f.t('cowork_task.action.stop', 'Stop') });
};

const unknownSteps: Rule = (f) => (f.planFailed && !f.plan
    ? say(f, 'unknown', f.t('cowork_task.moment.steps_unknown', 'I could not load the steps of this assignment.'), { do: 'retry', label: f.t('cowork_task.retry', 'Try again') })
    : null);

const changeReady: Rule = (f) => (f.change
    ? say(f, 'change_ready', f.t('cowork_task.moment.change_ready', 'Your change is ready and tested. Look at it and approve it.'), open('review', f.t('cowork_task.moment.look_at_change', 'Look at the change')))
    : null);

const pending: Rule = (f) => {
    if (!f.pending) return null;
    return f.pending === 'test'
        ? say(f, 'pending', f.t('cowork_task.moment.pending_test', 'Your change is not in the steps yet. Save and test it.'), { do: 'save', label: f.t('cowork_task.edit.save_test', 'Save and test') })
        : say(f, 'pending', f.t('cowork_task.moment.pending_save', 'Your change is not saved yet.'), { do: 'save', label: f.t('cowork_task.edit.save', 'Save') });
};

/** Something newer than that moment made it the past: a run, or an approval. */
const pastSince = ({ latest, plan }: MomentFacts, at: string | null): boolean => after(latest?.startedAt, at) || after(plan?.approved?.approvedAt, at);

/** The steps on screen wait: for a yes, or to be made again. */
const stepsWait = ({ plan }: MomentFacts): boolean => plan?.stale === true || (!!plan?.draft && !plan.upToDate);

/** The making of the steps failed, and nothing that came later made that the past. */
function failedMaking(f: MomentFacts): string | null {
    const { plan, here } = f;
    if (typeof here?.makeError === 'string') return here.makeError;
    const job = plan?.job;
    if (job?.kind !== 'make' || job.status !== 'failed' || pastSince(f, job.finishedAt)) return null;
    return here?.followedMaking || stepsWait(f) ? job.error ?? '' : null;
}

const makeFailed: Rule = (f) => {
    const why = failedMaking(f);
    if (why === null) return null;
    return say(f, 'make_failed', why
        ? f.t('cowork_task.orb.make_failed_why', 'I could not make the steps: {why}', { why: short(why) })
        : f.t('cowork_task.orb.make_failed', 'I could not make the steps. Tell me again what you need, in other words.'), makeAgain(f));
};

const testNotStarted: Rule = (f) => (f.here?.testError
    ? say(f, 'test_not_started', f.t('cowork_task.orb.test_not_started', 'The test could not start: {why}', { why: short(f.here.testError) }), { do: 'test', label: f.t('cowork_task.moment.test_again', 'Test it again') })
    : null);

const stale: Rule = (f) => (f.plan?.stale && f.plan.draft
    ? say(f, 'stale', f.t('cowork_task.moment.stale', 'Your change is not in these steps yet. Make them again.'), makeAgain(f))
    : null);

/** The steps themselves say that their last test did not pass. */
const planTestFailed = ({ plan }: MomentFacts): boolean => !!plan?.draft && !plan.upToDate && plan.tried?.current === true && plan.tried.status === 'failed';

/** A test of the steps on screen that did not pass: what this screen saw, or what the steps themselves say. */
const testedBadly: Rule = (f) => {
    const { plan, here, t } = f;
    const made = here?.tryState?.done ? here.tryState : null;
    if (!(made ? testFailed(plan, made) : planTestFailed(f))) return null;
    // A wrong order of the steps is something Bee can put right by herself.
    if (f.needs?.some((need) => need.problem === 'wiring')) return null;
    const state = made ?? f.failedTest;
    const at = state ? stoppedAt(state)?.title : undefined;
    const message = at
        ? t('cowork_task.orb.test_failed_at', 'The test stopped at “{step}”. Nothing was changed or sent.', { step: at })
        : t('cowork_task.steps.test_failed', 'The test stopped at a step. Nothing was changed or sent.');
    const moment = say(f, 'test_failed', message, open('steps', t('cowork_task.orb.see_what_failed', 'See what went wrong')), [{ do: 'ask', label: t('cowork_task.moment.ask_fix', 'Ask Bee to fix it') }]);
    const why = plainProblem(keptVerdict(plan, state));
    return why ? { ...moment, about: [message, why].join(' ') } : moment;
};

const testedWell: Rule = (f) => (f.here?.tryState?.done && !testStopped(f.here.tryState) && f.plan?.upToDate
    ? say(f, 'test_passed', f.t('cowork_task.steps.test_passed', 'Tested just now on your real data. Nothing was changed or sent.'))
    : null);

const needOf = (f: MomentFacts, ...kinds: Array<NeedCardData['kind']>) => f.needs?.find((need) => kinds.includes(need.kind));

const signIn: Rule = (f) => {
    const need = needOf(f, 'sign_in');
    if (!need) return null;
    const primary: MomentAction = need.connection?.canResume
        ? { do: 'resume', label: f.t('cowork_task.action.resume', 'Resume') }
        : { do: 'sign_in', label: f.t('cowork_home.need.sign_in', 'Sign in again') };
    return say(f, 'sign_in', connectionMessage(need, f.t), primary);
};

/** What a run that waits asks, in a line: said as it stops for it, and as long as it waits. */
export function asksWords(need: NeedCardData, t: TranslateFn): string {
    if (need.kind === 'review') return need.reason || t('cowork_home.need.review', 'The agent asks you to look at something');
    return need.decidedBy
        ? t('cowork_task.moment.decided_by', 'A message waits for {name} to decide.', { name: need.decidedBy })
        : t('cowork_task.moment.send', 'A message waits for you. Nothing is sent until you say so.');
}

const asksSomething: Rule = (f) => {
    const need = needOf(f, 'send', 'review');
    if (!need) return null;
    if (need.kind === 'review') return say(f, 'review', asksWords(need, f.t), open('review', f.t('cowork_task.moment.answer', 'Look and answer')));
    return say(f, 'send', asksWords(need, f.t), need.decidedBy ? null : open('review', f.t('cowork_task.moment.look_at_message', 'Look at the message')));
};

const makeFirst = (f: MomentFacts): MomentAction => ({ do: 'make', label: f.t('cowork_task.moment.make', 'Make the steps') });

const setup: Rule = (f) => {
    const need = needOf(f, 'setup');
    if (!need) return null;
    const others = otherWaysThanMaking(need) ? [open('review', f.t('cowork_task.moment.other_ways', 'Other ways'))] : [];
    return need.cause === 'stopped'
        ? say(f, 'setup', causeWords(need.cause, f.t), makeFirst(f), others)
        : say(f, 'setup', `${f.t('cowork_task.moment.setup', 'I could not make the steps yet.')} ${causeWords(need.cause, f.t)}`, { do: 'make', label: f.t('cowork_task.moment.setup_again', 'Try again') }, others);
};

/** It waits for its steps, and nobody started making them. */
export const stepsNotMade = (item: CoworkItem, plan: PlanState | undefined): boolean =>
    item.setup?.steps === 'wanted' && !!plan && !plan.automationId && !plan.job && !item.planJob;

const notMade: Rule = (f) => (stepsNotMade(f.item, f.plan)
    ? say(f, 'not_made', f.t('cowork_task.moment.not_made', 'The steps are not made yet. Until they are, nothing runs.'), makeFirst(f))
    : null);

const runAgain = (f: MomentFacts): MomentAction => ({ do: 'run', label: f.t('cowork_home.fix.run_again', 'Run it again') });
const seeRun = (f: MomentFacts): MomentAction => open('result', f.t('cowork_task.moment.see_run', 'See what happened'));

/** What a problem with its last run offers: run it again (where it can be), what happened, and Bee. */
function failedSteps(f: MomentFacts, canRun: boolean): Pick<TaskMoment, 'primary' | 'more'> {
    const ask: MomentAction = { do: 'ask', label: f.t('cowork_task.moment.ask_fix', 'Ask Bee to fix it') };
    if (f.latest?.outcome?.kind === 'ai_failed' && !after(f.plan?.approved?.approvedAt, f.latest.startedAt)) {
        return { primary: seeRun(f), more: canRun ? [ask, runAgain(f)] : [ask] };
    }
    return canRun ? { primary: runAgain(f), more: [seeRun(f), ask] } : { primary: seeRun(f), more: [ask] };
}

function planProblem(f: MomentFacts, need: NeedCardData): MomentAction {
    switch (need.problem) {
        case 'wiring': return { do: 'fix_wiring', label: f.t('cowork_home.fix.fix_it', 'Fix it for me') };
        case 'permission': return open('uses', f.t('cowork_task.orb.apps_model', 'Apps and model'));
        case 'signed_out': return { do: 'sign_in', label: f.t('cowork_home.need.sign_in', 'Sign in again') };
        case 'gone': return makeAgain(f);
        default: return open('steps', f.t('cowork_task.orb.see_what_failed', 'See what went wrong'));
    }
}

const broken: Rule = (f) => {
    const need = needOf(f, 'fix');
    if (!need) return null;
    const ofRun = f.latest && runFailed(f.latest) && need.runId === f.latest.id ? f.latest.plain?.trim() : '';
    const message = short(ofRun || need.reason || fixTitle(need.problem ?? 'failed', need.words, f.t, need.code), 240);
    return aboutLastRun(need)
        ? { kind: 'fix', message, ...failedSteps(f, need.canRun !== false && f.item.triggerKind !== 'app_event') }
        : say(f, 'fix', message, planProblem(f, need));
};

const repair: Rule = (f) => (needOf(f, 'repair')
    ? say(f, 'repair', f.t('cowork_task.moment.repair', 'I worked out a fix. Nothing changes until you approve it.'), open('review', f.t('cowork_task.moment.look_at_fix', 'Look at the fix')))
    : null);

/** Steps that were never approved and have to pass a test first; a failed test is told before this. */
const needsFirstTest = ({ plan }: MomentFacts): boolean => !!plan?.draft && !plan.upToDate && !plan.approved && plan.tried?.blocksApproval === true;

const firstTest: Rule = (f) => ((needOf(f, 'first_test') || needsFirstTest(f)) && !triedResultOf(f.plan)
    ? say(f, 'first_test', f.t('cowork_home.need.first_test', 'Test it once before it starts.'), { do: 'test', label: f.t('cowork_task.orb.test_once', 'Test it once') })
    : null);

const approve: Rule = (f) => {
    const { plan, t } = f;
    const need = needOf(f, 'check');
    if (!plan?.draft || plan.upToDate) return null;
    // An approved version goes on running; only steps that may do more than it are asked about.
    if (plan.approved && !need && !triedResultOf(plan)) return null;
    const message = need?.changed
        ? t('cowork_home.need.check_changed', 'The steps changed and may do more than you approved. Check them again.')
        : plan.tried?.current && plan.tried.status === 'passed'
            ? t('cowork_home.need.check', 'The steps are ready and tested. Check them once.')
            : t('cowork_task.moment.check', 'The steps are ready. Check them once.');
    return say(f, 'approve', message, open('review', t('cowork_task.orb.review_approve', 'Review and approve')));
};

const colleague: Rule = (f) => {
    const need = needOf(f, 'hand_off', 'invitation');
    return need ? say(f, 'colleague', need.kind === 'invitation'
        ? f.t('cowork_task.moment.invitation', 'A colleague invited this assignment to a desk.')
        : f.t('cowork_task.moment.hand_off', 'A colleague asks for the results of this assignment.'), open('review', f.t('cowork_task.moment.answer', 'Look and answer'))) : null;
};

const switchedOff: Rule = (f) => {
    const { item, t } = f;
    if (item.isActive !== false) return null;
    if (item.inactiveReason === 'choose_time') return say(f, 'choose_time', t('cowork_task.moment.choose_time', 'Choose when it runs. Until then it waits.'), open('when', t('cowork_task.moment.choose_when', 'Choose a time')));
    if (item.inactiveReason === 'budget') return say(f, 'budget', t('cowork_task.moment.budget', 'It stopped: its spending limit for this month is used up.'), open('budget', t('cowork_task.moment.see_limit', 'See the limit')));
    return pausedByOwner(item)
        ? say(f, 'paused', t('cowork_task.moment.paused', 'Paused. Nothing runs until you resume it.'), { do: 'resume', label: t('cowork_task.action.resume', 'Resume') })
        : null;
};

/** Its last run failed and nothing waits for that: put aside, or newer steps were approved since. */
const lastFailed: Rule = (f) => {
    const { item, latest, plan, t } = f;
    if (!latest || !runFailed(latest)) return null;
    const message = after(plan?.approved?.approvedAt, latest.startedAt)
        ? t('cowork_task.moment.failed_before', 'The last run failed before you approved these steps. Run it to see if it works now.')
        : short(runLine(latest, t, ''), 160);
    return { kind: 'failed', message, ...failedSteps(f, !item.triggerKind || item.triggerKind === 'schedule') };
};

const lastWaits: Rule = (f) => (f.latest && runStatus(f.latest) === 'needs'
    ? say(f, 'waits', short(runLine(f.latest, f.t, ''), 160), open('history', f.t('cowork_task.moment.see_run', 'See what happened')))
    : null);

/** When it starts next, as a sentence; '' when nothing is planned. */
function nextLine({ item, t, locale = 'en' }: MomentFacts): string {
    if (item.isActive === false) return '';
    const when = nextInSentence(item, t, locale);
    if (when) return t('cowork_task.moment.next', 'Next run: {when}.', { when });
    return startsByItself(item) && item.triggerKind && item.triggerKind !== 'schedule' ? t('cowork_task.moment.starts', 'It starts by itself: {when}.', { when: midSentence(whenLine(item, t)) }) : '';
}

/** How its last run went, as a sentence; '' before a first one. */
function lastLine(f: MomentFacts): string {
    const { latest, t } = f;
    if (!latest) return '';
    if (latest.status === 'stopped' && latest.outcome?.kind !== 'rejected') return t('cowork_task.moment.stopped', 'You stopped the last run.');
    if (runStatus(latest) === 'nothing') return short(runLine(latest, t, ''), 160);
    if (hasOutput(latest)) return startsByItself(f.item) ? t('cowork_task.moment.latest_ready', 'The latest result is ready.') : t('cowork_task.moment.result_ready', 'Your result is ready.');
    return short(runLine(latest, t, ''), 160);
}

/** Nothing waits and nothing is wrong: how it went, and what comes next. */
const atRest: Rule = (f) => {
    const { item, latest, t } = f;
    const last = lastLine(f);
    const next = nextLine(f);
    // When it runs next is in the line under its name; here it is said while there is nothing else to say.
    const message = last || next || t('cowork_task.moment.ready', 'It has not run yet.');
    if (latest?.status === 'stopped' && !next) return say(f, 'stopped', message, { do: 'run', label: t('cowork_home.fix.run_again', 'Run it again') });
    if (hasOutput(latest)) return say(f, next ? 'scheduled' : 'result', message, open('result', t('cowork_task.orb.open_result', 'Open result')), []);
    if (next || latest) return say(f, next ? 'scheduled' : 'result', message);
    const byHand = item.isActive !== false && (!item.triggerKind || item.triggerKind === 'schedule');
    return say(f, 'ready', message, byHand ? { do: 'run', label: t('cowork_task.action.run_now', 'Run now') } : null);
};

/** In order of urgency; the first that holds is what the assignment is at. */
const RULES: readonly Rule[] = [
    live, asking, unknownSteps, changeReady, pending, signIn, asksSomething, testNotStarted, setup, notMade, makeFailed, stale, testedBadly, testedWell,
    broken, repair, firstTest, approve, switchedOff, lastFailed, lastWaits, colleague, atRest,
];

export function taskMoment(facts: MomentFacts): TaskMoment {
    for (const rule of RULES) {
        const moment = rule(facts);
        if (moment) return moment;
    }
    return say(facts, 'ready', facts.t('cowork_task.orb.ready', 'How can I help with this assignment?'));
}
