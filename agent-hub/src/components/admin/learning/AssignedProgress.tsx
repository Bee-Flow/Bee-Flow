import { ClipboardList } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { Tone } from '@/components/shared/statusTone';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Select } from '@/ui/fields';
import StatusPill from '@/components/admin/compliance/shared/StatusPill';
import { courseTitle } from './courseTitles';
import { ASSIGNMENT_STATUSES, type AssignedCourse, type AssignmentStatus } from './learningTeamApi';

/** A card: a border on the surface, no shadow. */
const CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';

/** What the overview carries for this section (server/learning/orgOverview.js). */
export interface AssignedProgressMember {
    userId: string;
    displayName: string;
    email: string | null;
    assigned?: AssignedCourse[];
}

interface AssignedProgressProps {
    members: AssignedProgressMember[];
    /** Every course an assignment can name, for its title. */
    courses: Array<{ id: string; title: string }>;
}

const TONE: Record<AssignmentStatus, Tone> = { done: 'success', overdue: 'error', in_progress: 'warning', not_started: 'neutral', unavailable: 'neutral' };
const STATUS_FALLBACK: Record<AssignmentStatus, string> = {
    not_started: 'Not started', in_progress: 'In progress', done: 'Done', overdue: 'Overdue', unavailable: 'Not available to this person',
};

export const statusWord = (status: AssignmentStatus, t: TranslateFn) => t(`learn_admin.status.${status}`, STATUS_FALLBACK[status]);

const day = (iso: string | null, locale: string) => (iso ? new Date(iso).toLocaleDateString(locale) : '—');

interface Row extends AssignedCourse {
    key: string;
    member: AssignedProgressMember;
    title: string;
}

/**
 * Assigned training on the Overview: per person and assigned course the status (not started, in progress, done,
 * overdue, or not available to that person), when it was completed, the quiz score where known, and the due date.
 * A course assigned twice (on its own and in a path) shows once per assignment. Overdue first.
 */
export default function AssignedProgress({ members, courses }: AssignedProgressProps) {
    const { t, resolvedLocale } = useTranslation();
    const [status, setStatus] = useState<'' | AssignmentStatus>('');
    const titles = useMemo(() => new Map(courses.map((c) => [c.id, c.title])), [courses]);
    const rows = useMemo(() => {
        const out: Row[] = [];
        for (const m of members) {
            for (const a of m.assigned || []) {
                out.push({ ...a, key: `${m.userId}:${a.assignmentId}:${a.courseId}`, member: m, title: courseTitle(a.courseId, titles.get(a.courseId) || a.courseId, t) });
            }
        }
        const rank = (s: AssignmentStatus) => ASSIGNMENT_STATUSES.indexOf(s);
        return out.sort((x, y) => rank(x.status) - rank(y.status) || x.member.displayName.localeCompare(y.member.displayName) || x.title.localeCompare(y.title));
    }, [members, titles, t]);
    if (!rows.length) return null;
    const shown = status ? rows.filter((r) => r.status === status) : rows;

    return (
        <section className="mt-6" data-testid="assigned-progress">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className={cx('m-0 flex items-center gap-2 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    <ClipboardList className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                    {t('learn_admin.progress.title', 'Assigned training')}
                </h3>
                <Select value={status} onChange={(e) => setStatus(e.target.value as '' | AssignmentStatus)} aria-label={t('learn_admin.progress.col_status', 'Status')} wrapperClassName="w-auto" data-testid="assigned-progress-filter">
                    <option value="">{t('learn_admin.progress.all_statuses', 'All statuses')}</option>
                    {ASSIGNMENT_STATUSES.map((s) => <option key={s} value={s}>{statusWord(s, t)}</option>)}
                </Select>
            </div>
            <div className={cx(CARD, 'overflow-x-auto')}>
                <table className={cx('w-full border-collapse text-left', TEXT_SM)}>
                    <thead>
                        <tr className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>
                            <th className="px-4 py-2 font-medium">{t('learn_admin.progress.col_member', 'Member')}</th>
                            <th className="px-4 py-2 font-medium">{t('learn_admin.progress.col_course', 'Course')}</th>
                            <th className="px-4 py-2 font-medium">{t('learn_admin.progress.col_status', 'Status')}</th>
                            <th className="px-4 py-2 font-medium">{t('learn_admin.progress.col_completed', 'Completed')}</th>
                            <th className="px-4 py-2 text-right font-medium">{t('learn_admin.progress.col_score', 'Quiz score')}</th>
                            <th className="px-4 py-2 font-medium">{t('learn_admin.progress.col_due', 'Due')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {shown.map((r) => (
                            <tr key={r.key} className="border-t border-[var(--ui-border)]" data-testid={`assigned-row-${r.member.userId}-${r.courseId}`}>
                                <td className="px-4 py-2">
                                    <div className="font-medium text-[var(--ui-text)]">{r.member.displayName}</div>
                                    {r.member.email && <div className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{r.member.email}</div>}
                                </td>
                                <td className="px-4 py-2 text-[var(--ui-text)]">
                                    {r.title}
                                    <div className={cx('tabular-nums text-[var(--ui-text-subtle)]', TEXT_XS)}>{r.lessonsDone}/{r.lessonsTotal}</div>
                                </td>
                                <td className="px-4 py-2"><StatusPill tone={TONE[r.status]} testId={`assigned-status-${r.member.userId}-${r.courseId}`}>{statusWord(r.status, t)}</StatusPill></td>
                                <td className="px-4 py-2 tabular-nums text-[var(--ui-text-muted)]">{day(r.completedAt, resolvedLocale)}</td>
                                <td className="px-4 py-2 text-right tabular-nums text-[var(--ui-text-muted)]">{r.score == null ? '—' : `${r.score}%`}</td>
                                <td className="px-4 py-2 tabular-nums text-[var(--ui-text-muted)]">{r.dueDate || '—'}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {shown.length === 0 && <div className={cx('p-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('learn_admin.progress.empty', 'No one matches this status.')}</div>}
            </div>
        </section>
    );
}
