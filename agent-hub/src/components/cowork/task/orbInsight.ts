import type { CoworkItem, CoworkRun } from '@/api/cowork.types';
import type { PlanState, PlanTryState } from '@/api/coworkPlan.types';
import type { PlanMaking } from '@/hooks/useCoworkPlanMaker';
import type { TranslateFn } from '@/hooks/useTranslation';
import { fixTitle } from '../CoworkNeedFix';
import { connectionMessage, type NeedCardData } from '../coworkNeedsModel';
import { triedResultOf } from './CoworkTaskTested';
import { runFailed, runLine, runMarkdown } from './coworkTaskModel';
import { stoppedAt, testFailed } from './tryVerdict';

export interface OrbInsight {
    message: string;
    /** The one next step, matching the message: open a part of the assignment, or (`test`) start the test itself. */
    primary?: { view: 'review' | 'result' | 'uses' | 'steps'; label: string } | { action: 'test'; label: string };
    hasResult: boolean;
}

/** What this screen itself just did with the steps: made them again, or tested them. */
export interface OrbWorkDone {
    making?: PlanMaking;
    tryState?: PlanTryState | null;
    tryError?: Error | null;
}

const short = (text: string, max = 200) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function makingInsight(making: PlanMaking | undefined, t: TranslateFn, hasResult: boolean): OrbInsight | null {
    if (!making || making.running || making.error === null) return null;
    return {
        message: making.error ? t('cowork_task.orb.make_failed_why', 'I could not make the steps: {why}', { why: short(making.error) }) : t('cowork_task.orb.make_failed', 'I could not make the steps. Tell me again what you need, in other words.'),
        hasResult,
    };
}

function testInsight(plan: PlanState | undefined, state: PlanTryState, t: TranslateFn, hasResult: boolean): OrbInsight {
    if (testFailed(plan, state)) {
        const at = stoppedAt(state)?.title;
        return {
            message: at ? t('cowork_task.orb.test_failed_at', 'The test stopped at “{step}”. Nothing was changed or sent.', { step: at }) : t('cowork_task.steps.test_failed', 'The test stopped at a step. Nothing was changed or sent.'),
            primary: { view: 'steps', label: t('cowork_task.orb.see_what_failed', 'See what went wrong') }, hasResult,
        };
    }
    if (plan?.draft && !plan.upToDate) {
        return { message: t('cowork_task.orb.test_passed_approve', 'The test passed. Nothing was changed or sent. Look at the result and approve it.'), primary: { view: 'review', label: t('cowork_task.orb.review_approve', 'Review and approve') }, hasResult };
    }
    return { message: t('cowork_task.steps.test_passed', 'Tested just now on your real data. Nothing was changed or sent.'), hasResult };
}

/**
 * How what this screen just did ended, in plain words, before anything else: the steps could not be made, the test
 * could not start, or the test passed or stopped at a step. Null while nothing ended here.
 */
function workDoneInsight(done: OrbWorkDone, plan: PlanState | undefined, t: TranslateFn, hasResult: boolean): OrbInsight | null {
    const making = makingInsight(done.making, t, hasResult);
    if (making) return making;
    if (done.tryError) return { message: t('cowork_task.orb.test_not_started', 'The test could not start: {why}', { why: short(done.tryError.message) }), hasResult };
    return done.tryState?.done ? testInsight(plan, done.tryState, t, hasResult) : null;
}

function needMessage(need: NeedCardData, t: TranslateFn): string {
    switch (need.kind) {
        case 'fix': return need.reason || fixTitle(need.problem ?? 'failed', need.words, t);
        case 'check': return need.changed ? t('cowork_home.need.check_changed', 'The steps changed and may do more than you approved. Check them again.') : t('cowork_home.need.check', 'The steps are ready and tested. Check them once.');
        case 'first_test': return t('cowork_home.need.first_test', 'Test it once before it starts.');
        case 'sign_in': return connectionMessage(need, t);
        case 'send': return t('cowork_home.need.send_title', 'A message waits for you');
        case 'setup': return t('cowork_home.setup_card.title', 'Cowork could not set up the steps.');
        case 'repair': return t('cowork_home.need.repair_sub', 'Nothing changes until you approve it.');
        default: return need.reason || t('cowork_home.need.review', 'The agent asks you to look at something');
    }
}

function fixInsight(need: NeedCardData, latest: CoworkRun | null, plan: PlanState | undefined, t: TranslateFn): OrbInsight['primary'] {
    if (need.problem === 'permission') return {view: 'uses', label: t('cowork_task.orb.apps_model', 'Apps and model')};
    if (need.problem === 'wiring') return {view: 'review', label: t('cowork_home.fix.fix_it', 'Fix it for me')};
    if (latest && runFailed(latest)) return {view: 'result', label: t('cowork_task.orb.run_details', 'See run details')};
    if (plan?.draft) return {view: 'steps', label: t('cowork_task.orb.tests', 'Tests and permissions')};
    return undefined;
}

function failureInsight(need: NeedCardData, plan: PlanState | undefined, latest: CoworkRun | null, t: TranslateFn, hasResult: boolean): OrbInsight {
    const reason = needMessage(need, t);
    // What the server lists as wrong with a test names steps in its own words (an error class, a field): the Steps
    // view shows it under "Technical details". Here it is said plainly, with the way to it.
    if (plan?.tried?.current && plan.tried.status === 'failed') {
        return { message: t('cowork_task.steps.test_failed', 'The test stopped at a step. Nothing was changed or sent.'), primary: { view: 'steps', label: t('cowork_task.orb.see_what_failed', 'See what went wrong') }, hasResult };
    }
    const latestReason = latest && runFailed(latest) && need.runId === latest.id ? latest.plain?.trim() : undefined;
    return {message: (latestReason || reason).slice(0, 240), primary: fixInsight(need, latest, plan, t), hasResult};
}

function hasOutput(run: CoworkRun | null, markdown: string) {
    return Boolean(markdown) && run?.producedOutput !== false;
}

/** What waits (a need) or what the last test produced: the line, and the step it leads to. */
function waitingInsight(need: NeedCardData | undefined, preview: boolean, t: TranslateFn, hasResult: boolean): OrbInsight {
    // The first test is the next step: the button starts it, in the words of the line above it.
    if (need?.kind === 'first_test' && !preview) return { message: needMessage(need, t), primary: { action: 'test', label: t('cowork_task.orb.test_once', 'Test it once') }, hasResult };
    const label = preview && (!need || need.kind === 'check') ? t('cowork_task.orb.preview', 'Review test preview') : t('cowork_task.orb.review_result', 'Review assignment');
    return { message: need ? needMessage(need, t) : t('cowork_task.orb.preview_ready', 'Your test preview is ready.'), primary: { view: 'review', label }, hasResult };
}

function latestInsight(latest: CoworkRun, markdown: string, t: TranslateFn, hasResult: boolean): OrbInsight {
    const line = runLine(latest, t, markdown);
    const message = line.length > 160 ? line.slice(0, 157).trimEnd() + '…' : line;
    return { message, hasResult, primary: runFailed(latest) ? { view: 'result', label: t('cowork_task.orb.run_details', 'See run details') } : undefined };
}

export function orbInsight({ item, plan, latest, need, done = {}, t }: {
    item: CoworkItem; plan?: PlanState; latest: CoworkRun | null; need?: NeedCardData; done?: OrbWorkDone; t: TranslateFn;
}): OrbInsight {
    const preview = triedResultOf(plan);
    const markdown = latest ? runMarkdown(latest) : '';
    const hasResult = hasOutput(latest, markdown);
    const ended = workDoneInsight(done, plan, t, hasResult);
    if (ended) return ended;
    if (need?.kind === 'fix') return failureInsight(need, plan, latest, t, hasResult);
    if (need || preview) return waitingInsight(need, !!preview, t, hasResult);
    if (latest) return latestInsight(latest, markdown, t, hasResult);
    return { message: item.isActive === false ? t('cowork_task.result.paused_line', 'Nothing runs until you resume it.') : t('cowork_task.orb.ready', 'How can I help with this assignment?'), hasResult: false };
}
