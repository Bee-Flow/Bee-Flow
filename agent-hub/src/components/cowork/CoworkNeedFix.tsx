/**
 * The card of ./CoworkNeedCard.tsx for something that went wrong (`fix`): with the task's steps (their order, steps
 * that cannot run or are gone, a test that did not pass), or with its last run (an app that is no longer allowed, a
 * sign-in that ran out, a step that could not read from another or did not work, a list that never arrived, the AI's
 * own verdict, a run that took too long, or one that just failed).
 *
 * Always in plain words that name the step and the cause (./coworkNeedsModel.ts hands over the titles; never an error
 * text, an id or a tool's name), with ONE primary action that resolves it and a secondary way out. "Let the AI work it
 * out every run" can always be undone for a few seconds (./CoworkNeedSetup.tsx).
 */
import { Fragment } from 'react';
import { NeedFrame, useNeedAct, type NeedKindProps, type TaskFocus } from './CoworkNeedFrame';
import { AiChosen, useAiChoice } from './CoworkNeedSetup';
import type { NeedCardData, NeedProblem, NeedWords } from './coworkNeedsModel';
import type { CoworkRunCode } from '@/api/coworkNeedsYou';
import { PILL_PRIMARY, PILL_QUIET } from './coworkUi';
import { settingsPathForTab } from '@/authedApp/settingsRoutes';
import { resolveCoworkReview, runCoworkNow } from '@/api/coworkApi';
import { fixCoworkPlanWiring } from '@/api/coworkPlanApi';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';

/** What a button of the card does: fix the order, open the task (at its steps, or as it is), the AI, run, sign in. */
type FixMove = 'fix_wiring' | 'check' | 'see' | 'open' | 'ai' | 'run' | 'sign_in' | 'aside';
type Copy = readonly [string, string];

/** One way to say a problem: the words it needs (a step's title, an app's name), and the sentence. */
type Wording = readonly [needs: ReadonlyArray<keyof NeedWords>, copy: Copy];

/** Per problem its sentences, most specific first; the last one needs no words. */
const TITLES: Readonly<Record<NeedProblem, readonly Wording[]>> = {
    wiring: [[[], ['cowork_home.fix.wiring', 'The steps are in the wrong order, so it cannot run.']]],
    blocked: [[[], ['cowork_home.fix.blocked', 'The steps cannot run as they are.']]],
    tried_failed: [[[], ['cowork_home.fix.tried_failed', 'The test of the steps did not pass.']]],
    gone: [[[], ['cowork_home.fix.gone', 'The steps of this assignment are gone.']]],
    incomplete: [
        [['step'], ['cowork_home.fix.incomplete_step', '‘{step}’ found nothing to work on in the last run.']],
        [[], ['cowork_home.fix.incomplete', 'The last run did not do its work: a step found nothing to work on.']],
    ],
    ai_failed: [[[], ['cowork_home.fix.ai_verdict', 'Bee said it could not do the last run.']]],
    permission: [
        [['app'], ['cowork_home.fix.permission', '{app} is no longer allowed for this assignment.']],
        [[], ['cowork_home.fix.permission_some', 'An app this assignment uses is no longer allowed.']],
    ],
    signed_out: [
        [['app'], ['cowork_home.fix.signed_out', 'The sign-in of {app} ran out.']],
        [[], ['cowork_home.fix.signed_out_some', 'The sign-in of an app ran out.']],
    ],
    reads: [
        [['step', 'source'], ['cowork_home.fix.reads', '‘{step}’ could not read what it needs from ‘{source}’.']],
        [['step'], ['cowork_home.fix.reads_step', '‘{step}’ could not read what it needs.']],
        [[], ['cowork_home.fix.reads_some', 'A step could not read what it needs from an earlier step.']],
    ],
    step: [
        [['step'], ['cowork_home.fix.step', '‘{step}’ did not work in the last run.']],
        [[], ['cowork_home.fix.step_some', 'A step did not work in the last run.']],
    ],
    timeout: [[[], ['cowork_home.fix.timeout', 'The last run took too long and was stopped.']]],
    failed: [[[], ['cowork_home.fix.failed', 'The last run failed.']]],
};

const SEE_OR_AI: Copy = ['cowork_home.fix.see_or_ai', 'Open the assignment to see what is wrong, or let Bee work it out every run.'];
const SEE: Copy = ['cowork_home.fix.see', 'Open the assignment to see what is wrong.'];

interface Plan {
    /** The line under the sentence: with the AI as a way out (`ai`), or without. */
    sub: { ai: Copy | null; plain: Copy | null };
    primary: FixMove;
    /** The way out: for a task with fixed steps (`ai`), or for any other. */
    secondary: { ai: FixMove; plain: FixMove };
}

const both = (move: FixMove) => ({ ai: move, plain: move });

/** Per problem: the line under its sentence, the primary action and the way out. */
const PLANS: Readonly<Record<NeedProblem, Plan>> = {
    wiring: {
        sub: { ai: ['cowork_home.fix.wiring_sub', 'Cowork can fix the order of the steps. What the assignment may read and send stays the same.'], plain: null },
        primary: 'fix_wiring', secondary: both('ai'),
    },
    blocked: { sub: { ai: SEE_OR_AI, plain: SEE }, primary: 'check', secondary: { ai: 'ai', plain: 'run' } },
    tried_failed: { sub: { ai: SEE_OR_AI, plain: SEE }, primary: 'check', secondary: { ai: 'ai', plain: 'run' } },
    gone: { sub: { ai: ['cowork_home.fix.gone_ai', 'Bee can work it out every run instead.'], plain: null }, primary: 'ai', secondary: both('open') },
    incomplete: { sub: { ai: SEE, plain: SEE }, primary: 'check', secondary: both('run') },
    ai_failed: { sub: { ai: ['cowork_home.fix.ai_failed_sub', 'Open the assignment to read why.'], plain: ['cowork_home.fix.ai_failed_sub', 'Open the assignment to read why.'] }, primary: 'see', secondary: both('run') },
    permission: {
        sub: { ai: ['cowork_home.fix.permission_sub', 'Allow it again under Uses, or let Bee work it out every run.'], plain: ['cowork_home.fix.permission_sub_plain', 'Allow it again under Uses.'] },
        primary: 'see', secondary: { ai: 'ai', plain: 'run' },
    },
    signed_out: { sub: { ai: ['cowork_home.fix.signed_out_sub', 'Sign in again, then run it again.'], plain: ['cowork_home.fix.signed_out_sub', 'Sign in again, then run it again.'] }, primary: 'sign_in', secondary: both('run') },
    reads: { sub: { ai: SEE_OR_AI, plain: SEE }, primary: 'check', secondary: { ai: 'ai', plain: 'run' } },
    step: { sub: { ai: SEE, plain: SEE }, primary: 'check', secondary: both('run') },
    timeout: { sub: { ai: null, plain: null }, primary: 'run', secondary: both('see') },
    failed: { sub: { ai: ['cowork_home.fix.failed_sub', 'Open the assignment to see what happened.'], plain: ['cowork_home.fix.failed_sub', 'Open the assignment to see what happened.'] }, primary: 'see', secondary: both('run') },
};

/** The lines that send the reader to the assignment: not said inside it. */
const OPENS: ReadonlySet<string> = new Set([SEE[0], SEE_OR_AI[0], 'cowork_home.fix.ai_failed_sub', 'cowork_home.fix.failed_sub']);

const LABELS: Readonly<Record<FixMove, Copy>> = {
    fix_wiring: ['cowork_home.fix.fix_it', 'Fix it for me'],
    check: ['cowork_home.need.see_wrong', 'See what is wrong'],
    see: ['cowork_home.need.see_wrong', 'See what is wrong'],
    open: ['cowork_home.need.open_task', 'Open the assignment'],
    ai: ['cowork_home.fix.ai_every_run', 'Let Bee work it out every run'],
    run: ['cowork_home.fix.run_again', 'Run it again'],
    sign_in: ['cowork_home.need.sign_in', 'Sign in again'],
    aside: ['cowork_task.fix.put_aside', 'Put this aside'],
};

/** Why a run ended, where there is a code for it: said before the general sentence of its problem. */
const CODES: Readonly<Partial<Record<CoworkRunCode, Copy>>> = {
    budget: ['cowork_task.fix.budget', 'The last run stopped: the AI budget was used up.'],
    policy: ['cowork_task.fix.policy', 'The last run stopped: your organisation does not allow what it wanted to do.'],
    plan_refused: ['cowork_task.fix.plan_refused', 'The last run did not start: its steps are not approved as they are now.'],
    deadline: ['cowork_home.fix.timeout', 'The last run took too long and was stopped.'],
    interrupted: ['cowork_task.fix.interrupted', 'The last run was cut off before it was done.'],
    ai_unavailable: ['cowork_flow.fix.ai_unavailable', 'The last run stopped: the AI was not available.'],
    privacy: ['cowork_task.fix.privacy', 'The last run stopped: the Privacy Shield held back personal data.'],
};

/** The moves that open the assignment, and the part of it they mean. */
function focusOf(move: FixMove, problem: NeedProblem): TaskFocus {
    if (move === 'open') return 'review';
    if (problem === 'permission') return 'uses';
    return move === 'check' && !RUN_PROBLEMS.has(problem) ? 'steps' : 'result';
}

/** The problem is about the last run: what happened in it is what to see. */
const RUN_PROBLEMS: ReadonlySet<NeedProblem> = new Set<NeedProblem>(['incomplete', 'ai_failed', 'reads', 'step', 'timeout', 'failed']);

/** The sentence of a problem, with the step and the app it can name. */
export function fixTitle(problem: NeedProblem, words: NeedWords | undefined, t: TranslateFn, code?: CoworkRunCode | null): string {
    const coded = code ? CODES[code] : undefined;
    if (coded) return t(...coded);
    const has = (word: keyof NeedWords): boolean => !!words?.[word];
    const options = TITLES[problem] ?? TITLES.failed;
    const [, copy] = options.find(([needs]) => needs.every(has)) ?? options[options.length - 1] ?? TITLES.failed[0];
    return t(copy[0], copy[1], { step: words?.step ?? '', source: words?.source ?? '', app: words?.app ?? '' });
}

/** The buttons of a card: its primary action, the way out, and for a failed run to put it aside. Never to run what only an event starts. */
function movesOf(plan: Plan, way: 'ai' | 'plain', need: NeedCardData): FixMove[] {
    const ofRun = RUN_PROBLEMS.has(need.problem ?? 'blocked');
    const moves: FixMove[] = [plan.primary, plan.secondary[way]];
    // A run that failed is tried again first, here as on its own page; what happened in it is the other way.
    if (ofRun && moves.includes('run')) moves.sort((a, b) => Number(b === 'run') - Number(a === 'run'));
    const can = moves.filter((move) => move !== 'run' || need.canRun !== false);
    if (need.runId && ofRun) can.push('aside');
    return can.length > 0 ? can : ['see'];
}

/** Something went wrong with the steps or the last run: what, in plain words, the action that resolves it, and the other way. */
export function FixCard(props: NeedKindProps) {
    const { need, solo, onOpenTask, onDone } = props;
    const { t } = useTranslation();
    const act = useNeedAct(onDone);
    const ai = useAiChoice(need.itemId, act);
    if (ai.chosen) return <AiChosen {...props} onBack={ai.back} />;
    const problem = need.problem ?? 'blocked';
    const plan = PLANS[problem] ?? PLANS.failed;
    const way = need.hasSteps && !need.keepSteps ? 'ai' : 'plain';
    const id = need.itemId;
    const go = (move: FixMove) => {
        if (move === 'fix_wiring') act.mutate({ run: () => fixCoworkPlanWiring(id), done: t('cowork_home.done.fixed', 'Fixed. Cowork is testing the steps once; nothing is sent.') });
        else if (move === 'ai') ai.choose();
        else if (move === 'run') act.mutate({ run: () => runCoworkNow(id), done: solo ? t('cowork_task.talk.running', 'It is running. The result appears here when it is done.') : t('cowork_home.done.running', 'Running. The result lands in your notifications.') });
        else if (move === 'aside') act.mutate({ run: () => resolveCoworkReview(id, need.runId ?? '', { action: 'dismiss' }), done: t('cowork_task.fix.aside_done', 'Fine, I put it aside.') });
        else onOpenTask(id, focusOf(move, problem));
    };
    const button = (move: FixMove, className: string) => (move === 'sign_in'
        ? <a className={className} href={settingsPathForTab('integrations')}>{t(...LABELS[move])}</a>
        : <button type="button" className={className} disabled={act.isPending} onClick={() => go(move)}>{t(...LABELS[move])}</button>);
    const moves = movesOf(plan, way, need);
    const sub = plan.sub[way];
    // Inside the task there is nothing to open: say which step and why, where the server said it.
    const said = solo && need.reason ? need.reason : null;
    const opens = sub !== null && OPENS.has(sub[0]);
    return (
        <NeedFrame
            {...props} title={fixTitle(problem, need.words, t, need.code)} sub={said ?? (sub && !(solo && opens) ? t(...sub) : null)} error={act.error}
            actions={moves.map((move, i) => <Fragment key={move}>{button(move, i === 0 ? PILL_PRIMARY : PILL_QUIET)}</Fragment>)}
        />
    );
}
