import { Check, GraduationCap } from 'lucide-react';
import { useMemo } from 'react';
import { readLearningPath } from '@/api/learningPath';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { ListRow } from '@/ui/ListRow';
import { cx, TEXT_SM } from '@/ui/cx';
import type { HasFeature, LessonUser } from '@/api/lessons.types';
import { readCompletedMap } from '../learningProgress';
import { SCENARIOS, SURFACE_LESSONS, surfaceLessons, visibleScenarios, type Scenario, type ScenarioSurface } from '../scenarios';
import { openLessonPlayer, tryScenario } from './learnActions';
import { ScenarioCard } from './ScenarioCard';

/** How many examples the panel shows: enough to start from, few enough to read in the panel. */
export const PANEL_SCENARIO_LIMIT = 3;

/** The name of a surface in the panel's title. */
export function surfaceLabel(t: TranslateFn, surface: ScenarioSurface): string {
    const labels: Record<ScenarioSurface, string> = {
        chat: t('learn_hub.surface.chat', 'Chat'),
        documents: t('learn_hub.surface.documents', 'Documents'),
        agents: t('learn_hub.surface.agents', 'Agents'),
        automations: t('learn_hub.surface.automations', 'Automations'),
        apps: t('learn_hub.surface.apps', 'App Studio'),
        meetings: t('learn_hub.surface.meetings', 'Meetings'),
        knowledge: t('learn_hub.surface.knowledge', 'Knowledge'),
        admin: t('learn_hub.surface.admin', 'Admin dashboard'),
    };
    return labels[surface];
}

/** The examples of a surface for this person, their own role's first. */
export function panelScenarios(list: readonly Scenario[], role: string | null): Scenario[] {
    const own = list.filter((s) => s.role === role);
    const rest = list.filter((s) => s.role !== role);
    return [...own, ...rest].slice(0, PANEL_SCENARIO_LIMIT);
}

interface LearnHelpPanelProps {
    surface: ScenarioSurface;
    open: boolean;
    onClose: () => void;
    user: LessonUser | null | undefined;
    hasFeature?: HasFeature;
    /** Goes to an address in the app (a route scenario, the Learning Center). */
    navigate: (path: string) => void;
    /** The library and the lesson table; the generated ones unless a host hands others (a test). */
    scenarios?: readonly Scenario[];
    lessonTable?: Readonly<Partial<Record<ScenarioSurface, readonly string[]>>>;
}

/**
 * The help panel of a surface, on the right like every panel: the lessons about this surface (the lesson player
 * opens beside the app, so the surface stays usable) and up to three examples to try here, with a way into the
 * whole Learning Center.
 */
export function LearnHelpPanel({ surface, open, onClose, user, hasFeature, navigate, scenarios = SCENARIOS, lessonTable = SURFACE_LESSONS }: LearnHelpPanelProps) {
    const { t } = useTranslation();
    const lessons = useMemo(() => surfaceLessons(surface, user, hasFeature, lessonTable), [surface, user, hasFeature, lessonTable]);
    const examples = useMemo(
        () => panelScenarios(visibleScenarios(user, hasFeature, { surface }, scenarios), readLearningPath(user) || null),
        [surface, user, hasFeature, scenarios],
    );
    const done = useMemo(() => (open ? readCompletedMap(user) : {}), [open, user]);
    const playLesson = (lessonId: string) => { onClose(); openLessonPlayer(lessonId, { layout: 'docked' }); };
    const onTry = (scenario: Scenario, prompt: string) => { onClose(); tryScenario(scenario, prompt, { navigate }); };
    const name = surfaceLabel(t, surface);

    return (
        <Drawer open={open} onClose={onClose} size="wide" title={t('learn_hub.help.title', 'Learn: {surface}', { surface: name })}
            footer={<Button size="sm" icon={GraduationCap} onClick={() => { onClose(); navigate('/app/learn'); }} data-testid="learn-help-open-center">{t('learn_hub.help.open_center', 'Open the Learning Center')}</Button>}>
            <div className="flex flex-col gap-5" data-testid="learn-help-panel" data-surface={surface}>
                <section aria-labelledby="learn-help-lessons" className="flex flex-col gap-1">
                    <h3 id="learn-help-lessons" className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_SM)}>{t('learn_hub.help.lessons', 'Lessons')}</h3>
                    {lessons.length === 0 ? (
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('learn_hub.help.no_lessons', 'No lessons about this part of the app for your account yet.')}</p>
                    ) : lessons.map((lesson) => (
                        <div key={lesson.id} data-testid="learn-help-lesson" data-lesson={lesson.id}>
                            <ListRow icon={GraduationCap} title={t(lesson.titleKey, lesson.titleFallback)}
                                meta={t('learn_hub.help.minutes', '{n} min', { n: lesson.estMinutes || 1 })}
                                trailing={done[lesson.id] ? <Check aria-label={t('learn_hub.help.done', 'Done')} className="size-4 text-[var(--learn-complete)]" /> : undefined}
                                onOpen={() => playLesson(lesson.id)} />
                        </div>
                    ))}
                </section>
                {examples.length > 0 && (
                    <section aria-labelledby="learn-help-examples" className="flex flex-col gap-2">
                        <h3 id="learn-help-examples" className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_SM)}>{t('learn_hub.help.examples', 'Try it here')}</h3>
                        {examples.map((s) => <ScenarioCard key={s.id} scenario={s} onTry={onTry} onOpenLesson={playLesson} />)}
                    </section>
                )}
            </div>
        </Drawer>
    );
}
