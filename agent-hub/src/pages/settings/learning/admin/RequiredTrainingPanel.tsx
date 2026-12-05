import { GraduationCap, Info, Loader2, Lock, Save } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { trainingRulesKey, useTrainingRulesQuery, type TrainingRulesRead } from '@/api/queries/learningReads';
import { useAdminOrgScope } from '@/api/adminOrgScope';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';
import { ApiError } from '@/api/mutate';
import { apiRequest } from '@/api/typedRequest';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox, Select } from '@/ui/fields';

/** A card: a border on the surface, no shadow. */
const CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';

interface TrainingArea {
    id: string;
    labelKey: string;
    labelFallback: string;
    defaultCourseId: string;
}

interface TrainingCourse {
    id: string;
    title: string;
    own?: boolean;
    lessons: number;
}

const NO_AREAS_LIST: TrainingArea[] = [];
const NO_COURSES: TrainingCourse[] = [];
const NO_AREAS: Record<string, string> = {};

interface TrainingState {
    loading: boolean;
    error: string | null | undefined;
    catalog: TrainingArea[];
    courses: TrainingCourse[];
    areas: Record<string, string>;
}

/**
 * Required training — the org-admin side of "finish the course first".
 *
 * The rule this configures is a third axis beside permissions and plan
 * capabilities, and the one thing that makes it different is worth saying on
 * the screen rather than only in the code: the person it blocks can lift it
 * themselves, today, without asking anybody. That is why the copy talks about
 * what someone must FINISH rather than what they are denied.
 *
 * Reads and writes GET/PUT /ai/learning/training-rules. The whole map is sent
 * on save, so clearing a row removes the rule.
 */
/** What the panel shows of the read: the lists (empty until known) and the error to say, if any. */
function trainingStateOf(rules: ReturnType<typeof useTrainingRulesQuery<TrainingArea, TrainingCourse>>, saveError: string | null): TrainingState {
    return {
        loading: rules.isPending,
        error: saveError ?? (rules.isError ? errorMessage(rules.error) : null),
        catalog: rules.data?.catalog ?? NO_AREAS_LIST,
        courses: rules.data?.courses ?? NO_COURSES,
        areas: rules.data?.areas ?? NO_AREAS,
    };
}

export default function RequiredTrainingPanel() {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    // The organisation the dashboard's Organisation tab names (a platform admin's choice), else the caller's own.
    const orgId = useAdminOrgScope();
    const rules = useTrainingRulesQuery<TrainingArea, TrainingCourse>();
    const [saveError, setSaveError] = useState<string | null>(null);
    const state = trainingStateOf(rules, saveError);
    // The rules as edited; null follows the server's.
    const [edited, setEdited] = useState<Record<string, string> | null>(null);
    const draft = edited ?? state.areas;
    const setDraft = (update: (d: Record<string, string>) => Record<string, string>) => setEdited(update(draft));
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);

    const dirty = useMemo(
        () => JSON.stringify(draft) !== JSON.stringify(state.areas),
        [draft, state.areas],
    );

    const save = async () => {
        setSaving(true); setSaved(false);
        try {
            let res: Response;
            try {
                res = await apiRequest('PUT /ai/learning/training-rules', {
                    query: orgId ? { orgId } : undefined,
                    init: { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ areas: draft }) },
                });
            } catch (err) {
                if (!(err instanceof ApiError)) throw err;
                throw new Error(String(err.status));
            }
            const body = await res.json();
            queryClient.setQueryData<TrainingRulesRead<TrainingArea, TrainingCourse>>(trainingRulesKey(orgId), (prev) => (prev ? { ...prev, areas: body.areas || {} } : prev));
            setEdited(null);
            setSaveError(null);
            setSaved(true);
        } catch (_) {
            setSaveError(t('org.training.save_failed', 'Could not save. Try again.'));
        } finally {
            setSaving(false);
        }
    };

    const toggle = (areaId: string, on: boolean, defaultCourseId: string) => {
        setSaved(false);
        setDraft((d) => {
            const next = { ...d };
            if (on) next[areaId] = d[areaId] || defaultCourseId;
            else delete next[areaId];
            return next;
        });
    };

    if (state.loading) {
        return <div className={cx('flex items-center gap-2 p-5 text-[var(--ui-text-muted)]', TEXT_SM)}>
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />{t('common.loading', 'Loading…')}
        </div>;
    }

    const enabledCount = Object.keys(draft).length;

    return (
        <div className="flex flex-col gap-4" data-testid="required-training-panel">
            <div className="flex items-start gap-3 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] p-4">
                <div className="grid size-9 shrink-0 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)]">
                    <GraduationCap className="size-[18px] text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                    <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('org.training.title', 'Finish the course first')}</h3>
                    <div className={cx('text-pretty text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('org.training.intro', 'Pick the things people should be trained on before they build them. Reading and running are never blocked — someone who has not finished the agents course can still talk to agents and run what colleagues built; they just cannot create or change one yet. Unlike a permission, they can lift this themselves in an afternoon.')}
                    </div>
                </div>
            </div>

            <div className={cx(CARD, 'divide-y divide-[var(--ui-border)] overflow-hidden')}>
                {state.catalog.map((area: TrainingArea) => (
                    <AreaRow key={area.id} t={t} area={area} courses={state.courses}
                        courseId={draft[area.id] || ''}
                        onToggle={(on: boolean) => toggle(area.id, on, area.defaultCourseId)}
                        onPick={(courseId: string) => { setSaved(false); setDraft((d) => ({ ...d, [area.id]: courseId })); }} />
                ))}
            </div>

            <div className="flex items-center gap-3">
                <Button variant="primary" icon={Save} busy={saving} onClick={save} disabled={!dirty}>
                    {t('common.save', 'Save')}
                </Button>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {enabledCount === 0
                        ? t('org.training.none_on', 'Nothing requires training yet.')
                        : t('org.training.n_on', '{n} area(s) require a course.').replace('{n}', String(enabledCount))}
                </span>
                {saved && !dirty && <span className={cx('text-[var(--ui-success)]', TEXT_SM)}>{t('common.saved', 'Saved')}</span>}
                {state.error && <span className={cx('text-[var(--ui-danger)]', TEXT_SM)}>{state.error}</span>}
            </div>

            <div className={cx('flex items-start gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{t('org.training.exempt_note', 'Organisation admins are never blocked by these rules, and neither is anyone whose plan no longer includes the Learning Center — a rule nobody can satisfy would stop the workspace instead of teaching anyone.')}</span>
            </div>
        </div>
    );
}

function AreaRow({ t, area, courses, courseId, onToggle, onPick }: {
    t: TranslateFn;
    area: TrainingArea;
    courses: TrainingCourse[];
    courseId: string;
    onToggle: (on: boolean) => void;
    onPick: (courseId: string) => void;
}) {
    const on = !!courseId;
    return (
        <div className="flex items-center gap-3 px-4 py-3">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                <Checkbox checked={on} onChange={(e) => onToggle(e.target.checked)}
                    aria-label={t(area.labelKey, area.labelFallback)} />
                <span className="flex min-w-0 flex-col">
                    <span className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{t(area.labelKey, area.labelFallback)}</span>
                    {!on && <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{t('org.training.open_to_all', 'Open to anyone whose role allows it')}</span>}
                </span>
            </label>
            {on ? (
                <span className="flex shrink-0 items-center gap-2">
                    <Lock className="size-3.5 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('org.training.after', 'after')}</span>
                    <Select value={courseId} onChange={(e) => onPick(e.target.value)}
                        aria-label={t('org.training.pick_course', 'Course that unlocks {area}').replace('{area}', t(area.labelKey, area.labelFallback))}
                        wrapperClassName="max-w-[280px]">
                        {courses.map((c) => (
                            <option key={c.id} value={c.id}>
                                {c.title}{c.own ? ` · ${t('org.training.own_course', 'your course')}` : ''} ({t('learn.course.lesson_count', '{n} lessons').replace('{n}', String(c.lessons))})
                            </option>
                        ))}
                    </Select>
                </span>
            ) : null}
        </div>
    );
}
