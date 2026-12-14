/**
 * "This is what you would have received", at the top of an opened task (./CoworkTaskView.tsx) while its steps wait for
 * their approval: what the test of exactly these steps produced (GET /api/cowork/:id/plan `triedResult`, server
 * usecases/coworkPlanTryResult.mts), with who it would have gone to. Nothing was sent: it is the test's own output, so
 * the owner approves what they have seen.
 *
 * The decision is on the card itself, under what the test produced: what is asked ("The steps are ready and tested.
 * Check them once."), then, side by side, Approve (the steps on screen, by their fingerprint), "Change something"
 * (opens What in Settings, where the sentence is) and "Test, sends nothing" (once more). The page shows this card in place of the
 * "check the steps" card of Needs you, so there is one place to decide and one Approve on the page.
 */
import { CalendarClock, Check, FlaskConical, Pencil } from 'lucide-react';
import { canApprove, isTesting } from '@/api/coworkState';
import { canTry } from '../coworkPlanModel';
import { approvedWords } from './actionWords';
import { useOnce } from './useOnce';
import { ENTER } from '../coworkMotion';
import DeliveryNotice from './DeliveryNotice';
import { recipientWord } from './coworkTaskSendsModel';
import { BTN_PRIMARY, BTN_QUIET, CARD, CARD_HEAD, Failure, META, ROW_ACTIONS } from './taskUi';
import CoworkEffectPreview from './CoworkEffectPreview';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { useCoworkPlanActions } from '@/api/queries/coworkPlan';
import type { PlanState } from '@/api/coworkPlan.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { CoworkItem } from '@/api/cowork.types';
import { approveLabel, nextRunLine, staysPaused } from '../coworkSchedule';

/** The test's result while approval waits; null once the steps are approved, or when the test produced nothing to show. */
export function triedResultOf(plan: PlanState | undefined) {
    if (!plan || plan.upToDate) return null;
    return plan.triedResult ?? null;
}

interface CoworkTaskTestedProps {
    coworkId: string;
    plan: PlanState;
    /** The steps changed after an earlier approval: they are checked again, not for the first time. */
    changed?: boolean;
    /** The steps were approved: one sentence that says what happens now. */
    onApproved: (message: string) => void;
    /** Approved, and it waits for a time: ask for one. */
    onChooseTime?: () => void;
    /** Test the steps once more. */
    onTest: () => void;
    /** Make the steps again: they are older than the instructions. */
    onMakeAgain?: () => void;
    /** Open What in Settings. */
    onChange: () => void;
    /** The task's clock: Approve says when it then runs, and the next run is named with it. */
    schedule?: Pick<CoworkItem, 'repeatInterval' | 'daysOfWeek' | 'nextRunAt' | 'timeOfDay' | 'timezone' | 'triggerKind' | 'isActive'> & Partial<Pick<CoworkItem, 'inactiveReason'>> | null;
    t: TranslateFn;
}

type TriedResult = NonNullable<ReturnType<typeof triedResultOf>>;

/** What the test produced: what it would change or send, or what would have been received, and to whom. */
function TestedBody({ result, to, t }: { result: TriedResult; to: string | null | undefined; t: TranslateFn }) {
    return <>
            <h2 id="cowork-task-tested-h" className={`${CARD_HEAD} m-0`}>{result.effects?.length ? t('cowork_task.preview.heading', 'What this test would change or send') : t('cowork_task.tested.heading', 'This is what you would have received')}</h2>
            <p className={META}>
                {to
                    ? t('cowork_task.tested.to', 'From the test, on your real data. It would have gone to {who}. Nothing was sent.', { who: to })
                    : t('cowork_task.tested.safe', 'From the test, on your real data. Nothing was sent.')}
            </p>
            <CoworkEffectPreview effects={result.effects ?? []} t={t} />
            {result.text && <div className="cowork-trial-output">
                {result.title && <span className="text-[14px] font-semibold text-[var(--text-primary)] break-words">{result.title}</span>}
                <div className="min-w-0 break-words text-[var(--text-primary)]" data-testid="cowork-task-would-receive-text">
                    <MarkdownRenderer content={result.text} />
                </div>
            </div>}
    </>;
}

/** What is asked about the steps on screen: to approve them, or first to make or test them again. */
function askOf(plan: PlanState, changed: boolean, t: TranslateFn): string | null {
    if (plan.stale) return t('cowork_task.moment.stale', 'Your change is not in these steps yet. Make them again.');
    if (isTesting(plan)) return t('cowork_task.moment.testing', 'I’m testing the steps once. Nothing is changed or sent.');
    if (!canApprove(plan)) return null;
    return changed
        ? t('cowork_home.need.check_changed', 'The steps changed and may do more than you approved. Check them again.')
        : t('cowork_home.need.check', 'The steps are ready and tested. Check them once.');
}

/** When it runs next once it is approved; nothing of one that stays paused. */
const nextOf = (schedule: CoworkTaskTestedProps['schedule'], t: TranslateFn, locale: string): string | null =>
    (schedule && !staysPaused(schedule) ? nextRunLine(schedule, t, locale) : null);

/** The yes or no to what the test produced. */
function Decision({ coworkId, plan, changed = false, onApproved, onChooseTime, onTest, onMakeAgain, onChange, schedule = null, t }: CoworkTaskTestedProps) {
    const { locale } = useTranslation();
    const { approve } = useCoworkPlanActions(coworkId);
    const once = useOnce();
    const fingerprint = canApprove(plan) ? plan.draft?.fingerprint ?? null : null;
    const next = nextOf(schedule, t, locale);
    const ask = askOf(plan, changed, t);
    const onApprove = (print: string) => once(() => approve.mutateAsync(print).then(({ activation }) => {
        onApproved(approvedWords(activation, schedule, t, locale));
        if (activation === 'choose_time') onChooseTime?.();
    }));
    return (
            <div className="cowork-decision flex flex-col gap-2">
                {ask && <p className="m-0 text-[14px] leading-5 font-medium text-[var(--text-primary)]" data-testid="cowork-task-would-receive-ask">{ask}</p>}
                <div className={ROW_ACTIONS}>
                    {fingerprint && <button type="button" className={BTN_PRIMARY} disabled={approve.isPending} onClick={() => onApprove(fingerprint)}><Check size={16} aria-hidden="true" />{approveLabel(schedule, t, locale)}</button>}
                    {plan.stale && onMakeAgain && <button type="button" className={BTN_PRIMARY} onClick={onMakeAgain}>{t('cowork_task.moment.make_again', 'Make the steps again')}</button>}
                    <button type="button" className={BTN_QUIET} disabled={approve.isPending} onClick={onChange}><Pencil size={15} aria-hidden="true" />{t('cowork_task.tested.change', 'Change something')}</button>
                    <button type="button" className={BTN_QUIET} disabled={!canTry(plan) || isTesting(plan) || approve.isPending} onClick={onTest}><FlaskConical size={15} aria-hidden="true" />{t('cowork_task.steps.test', 'Test, sends nothing')}</button>
                </div>
                {fingerprint && next && <p className={META} data-testid="cowork-task-next-run"><CalendarClock size={15} aria-hidden="true" />{t('cowork_task.when.next_run', 'Next run: {when}', { when: next })}</p>}
                <Failure error={approve.error} t={t} />
            </div>
    );
}

export default function CoworkTaskTested(props: CoworkTaskTestedProps) {
    const { plan, t } = props;
    const result = triedResultOf(plan);
    if (!result) return null;
    return (
        <section className={`${CARD} ${ENTER}`} aria-labelledby="cowork-task-tested-h" data-testid="cowork-task-would-receive">
            <DeliveryNotice plan={plan} t={t} />
            <TestedBody result={result} to={recipientWord(plan.draft?.recipients?.[result.stepId], t)} t={t} />
            {/* On small screens the decision follows the preview so it stays readable. */}
            <Decision {...props} />
        </section>
    );
}
