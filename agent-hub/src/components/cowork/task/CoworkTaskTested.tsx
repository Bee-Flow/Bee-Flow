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
import { useQueryClient } from '@tanstack/react-query';
import { ENTER } from '../coworkMotion';
import { recipientWord } from './coworkTaskSendsModel';
import { BTN_PRIMARY, BTN_QUIET, CARD, CARD_HEAD, Failure, META, ROW_ACTIONS } from './taskUi';
import CoworkEffectPreview from './CoworkEffectPreview';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { useCoworkPlanActions } from '@/api/queries/coworkPlan';
import type { PlanState } from '@/api/coworkPlan.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { CoworkItem } from '@/api/cowork.types';
import { approveLabel, nextRunLine } from '../coworkSchedule';
import { dueOnce } from '@/utils/coworkTaskState';

/** The test's result while approval waits; null once the steps are approved, or when the test produced nothing to show. */
export function triedResultOf(plan: PlanState | undefined) {
    if (!plan || plan.upToDate) return null;
    return plan.triedResult ?? null;
}

interface CoworkTaskTestedProps {
    coworkId: string;
    plan: PlanState;
    /** The fingerprint of the steps on screen, which approving sends; without one (nothing waits for approval) there is no Approve. */
    fingerprint: string | null;
    /** The steps changed after an earlier approval: they are checked again, not for the first time. */
    changed?: boolean;
    /** The steps were approved: one sentence that says so. */
    onApproved: (message: string) => void;
    /** Test the steps once more; `testing` while a test cannot be started (one is starting, or the steps cannot be tested). */
    onTest: () => void;
    testing: boolean;
    /** Open What in Settings. */
    onChange: () => void;
    /** The task's clock: Approve says when it then runs, and the next run is named in its own time zone. */
    schedule?: Pick<CoworkItem, 'repeatInterval' | 'daysOfWeek' | 'nextRunAt' | 'timeOfDay' | 'timezone' | 'triggerKind' | 'isActive'> | null;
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
            {result.text && <div className="flex flex-col gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2.5">
                {result.title && <span className="text-[14px] font-semibold text-[var(--text-primary)] break-words">{result.title}</span>}
                <div className="min-w-0 break-words text-[var(--text-primary)]" data-testid="cowork-task-would-receive-text">
                    <MarkdownRenderer content={result.text} />
                </div>
            </div>}
    </>;
}

export default function CoworkTaskTested({ coworkId, plan, fingerprint, changed = false, onApproved, onTest, testing, onChange, schedule = null, t }: CoworkTaskTestedProps) {
    const { locale } = useTranslation();
    const client = useQueryClient();
    const { approve } = useCoworkPlanActions(coworkId);
    const result = triedResultOf(plan);
    if (!result) return null;
    const next = schedule ? nextRunLine(schedule, locale) : null;
    const to = recipientWord(plan.draft?.recipients?.[result.stepId], t);
    const onApprove = (print: string) => approve.mutate(print, {
        // Every Cowork read again: the card under Needs you goes, and the task's status follows.
        onSuccess: async () => {
            await client.invalidateQueries({ queryKey: ['cowork'] });
            onApproved(schedule && dueOnce(schedule) ? '' : t('cowork_home.done.approved', 'Approved. It runs by itself from now on.'));
        },
    });
    return (
        <section className={`${CARD} ${ENTER}`} aria-labelledby="cowork-task-tested-h" data-testid="cowork-task-would-receive">
            <TestedBody result={result} to={to} t={t} />
            {fingerprint && (
                <p className="m-0 text-[14px] leading-5 font-medium text-[var(--text-primary)]" data-testid="cowork-task-would-receive-ask">
                    {changed
                        ? t('cowork_home.need.check_changed', 'The steps changed and may do more than you approved. Check them again.')
                        : t('cowork_home.need.check', 'The steps are ready and tested. Check them once.')}
                </p>
            )}
            {/* The three answers side by side: approve what was seen, change it, or test once more. */}
            <div className={ROW_ACTIONS}>
                {fingerprint && <button type="button" className={BTN_PRIMARY} disabled={approve.isPending} onClick={() => onApprove(fingerprint)}>{approveLabel(schedule, t, locale)}</button>}
                <button type="button" className={BTN_QUIET} onClick={onChange}>{t('cowork_task.tested.change', 'Change something')}</button>
                <button type="button" className={BTN_QUIET} disabled={testing || approve.isPending} onClick={onTest}>{t('cowork_task.steps.test', 'Test, sends nothing')}</button>
            </div>
            {fingerprint && next && <p className={META} data-testid="cowork-task-next-run">{t('cowork_task.when.next_run', 'Next run: {when}', { when: next })}</p>}
            <Failure error={approve.error} t={t} />
        </section>
    );
}
