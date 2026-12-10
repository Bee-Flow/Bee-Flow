import { ClipboardList } from 'lucide-react';
import type { MyAssignment } from '@/api/queries/learningCenter';
import { getCourse } from '@/components/onboarding/courses';
import { getLearningPath } from '@/components/onboarding/learningPaths';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { formatDate } from '@/utils/dateFormatters';

type TFn = ReturnType<typeof useTranslation>['t'];

/** The assignment's name in the reader's language: the bundled course or path title, else the server's. */
function assignmentTitle(a: MyAssignment, t: TFn): string {
    if (a.targetType === 'path') {
        const path = getLearningPath(a.targetId);
        return path ? t(path.titleKey, path.titleFallback) : a.title;
    }
    const course = getCourse(a.targetId);
    return course ? t(course.titleKey, course.titleFallback) : a.title;
}

/** The course to open: the first one of the assignment that is not done yet. */
function nextCourseId(a: MyAssignment): string | null {
    const open = a.courses.find((c) => c.status !== 'done' && c.status !== 'unavailable');
    return open ? open.courseId : null;
}

/**
 * "Assigned to you": what an administrator gave this person to learn, open ones only, overdue first (the server's
 * order). Each row says how far the learner is and when it is due, and opens the next course of it.
 */
export function AssignedList({ assignments, onOpenCourse }: { assignments: readonly MyAssignment[]; onOpenCourse: (courseId: string) => void }) {
    const { t, locale } = useTranslation();
    const open = assignments.filter((a) => a.status !== 'done' && a.status !== 'unavailable' && nextCourseId(a));
    if (!open.length) return null;
    return (
        <div className="flex flex-col gap-1.5" data-testid="learn-assigned">
            <div className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('learn_hub.assigned.title', 'Assigned to you')}</div>
            <ul className="m-0 flex list-none flex-col rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0">
                {open.map((a) => {
                    const done = a.courses.reduce((n, c) => n + c.lessonsDone, 0);
                    const total = a.courses.reduce((n, c) => n + c.lessonsTotal, 0);
                    const courseId = nextCourseId(a) as string;
                    const overdue = a.status === 'overdue';
                    return (
                        <li key={a.id} data-testid="learn-assigned-item" data-status={a.status}
                            className="flex items-center gap-3 border-t border-[var(--ui-border)] px-4 py-2.5 first:border-t-0">
                            <ClipboardList aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-subtle)]" />
                            <div className="flex min-w-0 flex-1 flex-col">
                                <span className={cx('truncate text-[var(--ui-text)]', TEXT_SM)}>{assignmentTitle(a, t)}</span>
                                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                                    {t('learn_hub.assigned.progress', '{done}/{total} lessons', { done, total })}
                                    {a.dueDate && ' · '}
                                    {a.dueDate && (overdue
                                        ? <span className="font-medium text-[var(--ui-danger)]">{t('learn_hub.assigned.overdue', 'Overdue since {date}', { date: formatDate(a.dueDate, { locale }) })}</span>
                                        : t('learn_hub.assigned.due', 'Due {date}', { date: formatDate(a.dueDate, { locale }) }))}
                                </span>
                            </div>
                            <Button size="sm" variant="ghost" onClick={() => onOpenCourse(courseId)}>{t('learn_hub.assigned.open', 'Open')}</Button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
