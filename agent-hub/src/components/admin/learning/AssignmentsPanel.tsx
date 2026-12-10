import { BellOff, Plus, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox, Select, TextField } from '@/ui/fields';
import StatusPill from '@/components/admin/compliance/shared/StatusPill';
import { courseTitle, pathTitle, targetTitle } from './courseTitles';
import { useAssignmentMutations, useLearningAssignmentsQuery, type AssignmentSummary, type AssignmentsRead, type NewAssignment } from './learningTeamApi';

/** A card: a border on the surface, no shadow. */
const CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';
const LABEL = cx('flex flex-col gap-1 text-[var(--ui-text-muted)]', TEXT_XS);

/** The select's value for a target: "path:everyday" or "course:course-foundations". */
const targetValue = (type: 'course' | 'path', id: string) => `${type}:${id}`;

interface Draft {
    target: string;
    audience: string;
    dueDate: string;
    remind: boolean;
}
const EMPTY_DRAFT: Draft = { target: '', audience: 'everyone', dueDate: '', remind: true };

function bodyOf(draft: Draft): NewAssignment | null {
    const split = draft.target.indexOf(':');
    if (split < 0) return null;
    const targetType = draft.target.slice(0, split) === 'path' ? 'path' : 'course';
    const group = draft.audience !== 'everyone';
    return {
        targetType,
        targetId: draft.target.slice(split + 1),
        audienceType: group ? 'group' : 'everyone',
        groupId: group ? draft.audience : null,
        dueDate: draft.dueDate || null,
        remind: draft.remind,
    };
}

/**
 * Assignments: an admin gives a course or a learning path to everyone or to one group, with an optional due date,
 * and sees per assignment how many people finished it. The people it reaches see it as "Assigned to you" in the
 * Learning Center; the per-person view is the Overview's "Assigned training". Server: routes/ai/learningTeam.mts.
 */
export default function AssignmentsPanel() {
    const { t } = useTranslation();
    const read = useLearningAssignmentsQuery();
    const { assign, remove } = useAssignmentMutations();
    const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
    const [failed, setFailed] = useState<string | null>(null);
    const data = read.data;

    const submit = async () => {
        const body = bodyOf(draft);
        if (!body) return;
        setFailed(null);
        try {
            await assign.mutateAsync(body);
            setDraft(EMPTY_DRAFT);
        } catch {
            setFailed(t('learn_admin.assign.failed', 'Could not save the assignment.'));
        }
    };
    const drop = async (id: string) => {
        setFailed(null);
        try {
            await remove.mutateAsync(id);
        } catch {
            setFailed(t('learn_admin.assign.remove_failed', 'Could not remove the assignment.'));
        }
    };

    if (read.isError) {
        return <div className={cx(CARD, 'p-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('learn_admin.assign.load_failed', 'Could not load the assignments.')}</div>;
    }

    return (
        <div className="flex flex-col gap-6">
            <section className={cx(CARD, 'p-5')} data-testid="assign-form">
                <h3 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('learn_admin.assign.title', 'Assign training')}</h3>
                <p className={cx('mt-1 mb-4 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('learn_admin.assign.intro', 'Give a course or a whole learning path to everyone or to one group. People see it as "Assigned to you" in the Learning Center.')}
                </p>
                <div className="grid gap-3 md:grid-cols-[2fr_1.5fr_1fr]">
                    <label className={LABEL}>
                        {t('learn_admin.assign.what', 'Course or path')}
                        <TargetSelect data={data} value={draft.target} onChange={(target) => setDraft((d) => ({ ...d, target }))} t={t} />
                    </label>
                    <label className={LABEL}>
                        {t('learn_admin.assign.who', 'Assign to')}
                        <Select value={draft.audience} onChange={(e) => setDraft((d) => ({ ...d, audience: e.target.value }))} data-testid="assign-audience">
                            <option value="everyone">{t('learn_admin.assign.everyone', 'Everyone in the organisation')}</option>
                            {(data?.groups || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                        </Select>
                    </label>
                    <label className={LABEL}>
                        {t('learn_admin.assign.due', 'Due date (optional)')}
                        <TextField type="date" value={draft.dueDate} onChange={(e) => setDraft((d) => ({ ...d, dueDate: e.target.value }))} data-testid="assign-due" />
                    </label>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <label className={cx('flex items-center gap-2 text-[var(--ui-text)]', TEXT_SM)}>
                        <Checkbox checked={draft.remind} onChange={(e) => setDraft((d) => ({ ...d, remind: e.target.checked }))} data-testid="assign-remind" />
                        {t('learn_admin.assign.remind', 'Send reminders by notification and email until it is done')}
                    </label>
                    <Button variant="primary" icon={Plus} busy={assign.isPending} disabled={!draft.target || assign.isPending} onClick={submit} data-testid="assign-submit">
                        {assign.isPending ? t('learn_admin.assign.saving', 'Assigning…') : t('learn_admin.assign.submit', 'Assign')}
                    </Button>
                </div>
                {failed && <p role="alert" className={cx('mt-3 mb-0 text-[var(--ui-danger)]', TEXT_SM)}>{failed}</p>}
            </section>

            <section data-testid="assign-list">
                <h3 className={cx('m-0 mb-3 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('learn_admin.assign.list_title', 'Current assignments')}</h3>
                {data && data.assignments.length === 0 && (
                    <div className={cx(CARD, 'p-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('learn_admin.assign.empty', 'Nothing assigned yet.')}</div>
                )}
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {(data?.assignments || []).map((a) => (
                        <AssignmentRow key={a.id} a={a} t={t} busy={remove.isPending && remove.variables === a.id} onRemove={() => drop(a.id)} />
                    ))}
                </ul>
            </section>
        </div>
    );
}

function TargetSelect({ data, value, onChange, t }: { data: AssignmentsRead | undefined; value: string; onChange: (v: string) => void; t: TranslateFn }) {
    const builtIn = (data?.courses || []).filter((c) => !c.own);
    const own = (data?.courses || []).filter((c) => c.own);
    return (
        <Select value={value} onChange={(e) => onChange(e.target.value)} data-testid="assign-target">
            <option value="">{t('learn_admin.assign.choose', 'Choose a course or path')}</option>
            {(data?.paths || []).length > 0 && (
                <optgroup label={t('learn_admin.assign.paths', 'Learning paths')}>
                    {(data?.paths || []).map((p) => <option key={p.id} value={targetValue('path', p.id)}>{pathTitle(p.id, p.title, t)}</option>)}
                </optgroup>
            )}
            {builtIn.length > 0 && (
                <optgroup label={t('learn_admin.assign.courses', 'Courses')}>
                    {builtIn.map((c) => <option key={c.id} value={targetValue('course', c.id)}>{courseTitle(c.id, c.title, t)}</option>)}
                </optgroup>
            )}
            {own.length > 0 && (
                <optgroup label={t('learn_admin.assign.own_courses', "Your organisation's courses")}>
                    {own.map((c) => <option key={c.id} value={targetValue('course', c.id)}>{c.title}</option>)}
                </optgroup>
            )}
        </Select>
    );
}

function AssignmentRow({ a, t, busy, onRemove }: { a: AssignmentSummary; t: TranslateFn; busy: boolean; onRemove: () => void }) {
    const counted = a.assignees - a.counts.unavailable;
    const audience = a.audienceType === 'everyone'
        ? t('learn_admin.assign.everyone', 'Everyone in the organisation')
        : (a.groupName || t('learn_admin.assign.group_gone', 'Removed group'));
    return (
        <li className={cx(CARD, 'flex flex-wrap items-center gap-3 px-4 py-3')} data-testid={`assignment-${a.id}`}>
            <div className="min-w-0 flex-1">
                <div className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    {targetTitle(a, t)}
                    <span className={cx('ml-2 font-normal text-[var(--ui-text-subtle)]', TEXT_XS)}>
                        {a.targetType === 'path' ? t('learn_admin.assign.kind_path', 'Path') : t('learn_admin.assign.kind_course', 'Course')}
                    </span>
                </div>
                <div className={cx('mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    <span className="inline-flex items-center gap-1"><Users className="size-3.5" aria-hidden="true" />{audience}</span>
                    <span>{a.dueDate ? t('learn_admin.assign.due_on', 'Due {date}', { date: a.dueDate }) : t('learn_admin.assign.no_due', 'No due date')}</span>
                    {!a.remind && <span className="inline-flex items-center gap-1"><BellOff className="size-3.5" aria-hidden="true" />{t('learn_admin.assign.reminders_off', 'No reminders')}</span>}
                </div>
            </div>
            <div className="flex items-center gap-2">
                <StatusPill tone={counted > 0 && a.counts.done >= counted ? 'success' : 'neutral'} testId={`assignment-progress-${a.id}`}>
                    {t('learn_admin.assign.progress', '{done} of {total} done', { done: a.counts.done, total: counted })}
                </StatusPill>
                {a.counts.overdue > 0 && (
                    <StatusPill tone="warning" testId={`assignment-overdue-${a.id}`}>
                        {t('learn_admin.assign.overdue_count', '{n} overdue', { n: a.counts.overdue })}
                    </StatusPill>
                )}
                <Button variant="ghost" size="sm" icon={Trash2} busy={busy} disabled={busy} onClick={onRemove} data-testid={`assignment-remove-${a.id}`}>
                    {t('learn_admin.assign.remove', 'Remove')}
                </Button>
            </div>
        </li>
    );
}
