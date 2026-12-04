// "My work", the strip at the top of Tasks: what is due this week, which meetings are coming and what waits for my
// decision, each a row that goes to the thing itself. Quiet on purpose: three short columns without fills, a column
// that has nothing is left out, and when nothing at all is there it says what will appear.

import { useOptionalNavigation } from '@/authedApp/NavigationContext';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING_INSET, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { formatDue, isOverdue } from '../workspace/tasks/taskText';
import type { MyTask } from './myTasksModel';
import { tasksDueSoon, type StripMeeting } from './myWorkModel';
import { useApprovalsWaiting, useMeetingsNextWeek } from './useMyWork';

/** Rows shown per column; the rest is a line that says how many more. */
const ROWS = 4;

const ROW = cx('flex w-full min-w-0 items-baseline justify-between gap-3 rounded-[var(--ui-radius-md)] px-2 py-1 text-left hover:bg-[var(--ui-bg-subtle)]', FOCUS_RING_INSET);

function Column({ title, count, testId, children }: { title: string; count: number; testId: string; children: React.ReactNode }) {
    const { t } = useTranslation();
    return (
        <section className="min-w-0" aria-label={title} data-testid={testId}>
            <h3 className={cx('m-0 mb-1 px-2 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{title} <span className="tabular-nums">{count}</span></h3>
            <ul className="m-0 flex list-none flex-col p-0">{children}</ul>
            {count > ROWS && <p className={cx('m-0 px-2 py-1 text-[var(--ui-text-subtle)]', TEXT_XS)}>{t('my_work.strip.more', 'and {count} more', { count: count - ROWS })}</p>}
        </section>
    );
}

function Row({ label, hint, onClick, danger, testId }: { label: string; hint?: string; onClick: () => void; danger?: boolean; testId?: string }) {
    return (
        <li>
            <button type="button" className={ROW} onClick={onClick} data-testid={testId}>
                <span className={cx('min-w-0 truncate text-[var(--ui-text)]', TEXT_SM)}>{label}</span>
                {hint && <span className={cx('shrink-0 tabular-nums', TEXT_XS, danger ? 'text-[var(--error-ink)]' : 'text-[var(--ui-text-subtle)]')}>{hint}</span>}
            </button>
        </li>
    );
}

/** `do 12 dec · 14:00`; a whole day has no time. */
function when(m: StripMeeting): string {
    const date = new Date(m.at);
    const day = date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    return m.dateOnly ? day : `${day} · ${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

interface MyWorkStripProps {
    /** My open tasks across my projects (the ones the page already holds). */
    tasks: readonly MyTask[];
    /** Whether the tasks are all in yet: an empty strip is not claimed while some are still loading. */
    tasksReady: boolean;
    onOpenTask: (item: MyTask) => void;
}

export default function MyWorkStrip({ tasks, tasksReady, onOpenTask }: MyWorkStripProps) {
    const { t, locale } = useTranslation();
    const navigate = useOptionalNavigation()?.navigateToPage;
    const due = tasksDueSoon(tasks);
    const { meetings, loading: meetingsLoading } = useMeetingsNextWeek();
    const { approvals, loading: approvalsLoading } = useApprovalsWaiting();
    const empty = due.length === 0 && meetings.length === 0 && approvals.length === 0;
    if (empty && (!tasksReady || meetingsLoading || approvalsLoading)) return null;
    return (
        <section aria-label={t('my_work.strip.heading', 'My work')} className="mb-5 border-b border-[var(--ui-border)] pb-4" data-testid="my-work-strip">
            <h2 className={cx('m-0 mb-2 font-semibold text-[var(--ui-text)]', TEXT_SM)}>{t('my_work.strip.heading', 'My work')}</h2>
            {empty ? (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="my-work-empty">
                    {t('my_work.strip.empty', 'Your tasks that are due this week, your meetings in the next 7 days and approvals waiting for you appear here.')}
                </p>
            ) : (
                <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-3">
                    {due.length > 0 && (
                        <Column title={t('my_work.strip.tasks', 'Tasks due this week')} count={due.length} testId="my-work-tasks">
                            {due.slice(0, ROWS).map((item) => (
                                <Row key={item.task.id} label={item.task.title} onClick={() => onOpenTask(item)} testId={`my-work-task-${item.task.id}`}
                                    hint={item.task.dueDate ? formatDue(item.task.dueDate, locale) : undefined} danger={isOverdue(item.task.dueDate, item.task.status)} />
                            ))}
                        </Column>
                    )}
                    {meetings.length > 0 && (
                        <Column title={t('my_work.strip.meetings', 'Meetings in the next 7 days')} count={meetings.length} testId="my-work-meetings">
                            {meetings.slice(0, ROWS).map((m) => (
                                <Row key={m.id} label={m.title || t('meetings.untitled', 'Untitled meeting')} hint={when(m)} onClick={() => navigate?.('meetings')} testId="my-work-meeting" />
                            ))}
                        </Column>
                    )}
                    {approvals.length > 0 && (
                        <Column title={t('my_work.strip.approvals', 'Waiting for your decision')} count={approvals.length} testId="my-work-approvals">
                            {approvals.slice(0, ROWS).map((a) => (
                                <Row key={a.id} label={a.prompt || t('approvals.untitled', 'Approval requested')} onClick={() => navigate?.(`studio/approvals/${a.id}`)} testId="my-work-approval" />
                            ))}
                        </Column>
                    )}
                </div>
            )}
        </section>
    );
}
