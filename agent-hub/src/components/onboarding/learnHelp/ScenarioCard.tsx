import { BookOpen, MessageSquare, ArrowRight } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { getLesson } from '../lessons';
import { scenarioKeys, type Scenario } from '../scenarios';

/**
 * One example of real work: what it is, the lesson that teaches it, and "Try it". A chat example opens a new chat
 * with its prompt typed in (not sent); any other example goes to the page where it is done. The card has a border
 * and no fill: colour is for state, never for decoration.
 */
interface ScenarioCardProps {
    scenario: Scenario;
    onTry: (scenario: Scenario, prompt: string) => void;
    /** Opens the linked lesson; without it the lesson is not offered. */
    onOpenLesson?: (lessonId: string) => void;
}

export function ScenarioCard({ scenario, onTry, onOpenLesson }: ScenarioCardProps) {
    const { t } = useTranslation();
    const keys = scenarioKeys(scenario.id);
    const title = t(keys.title);
    const prompt = t(keys.prompt, '');
    const lesson = scenario.lessonId ? getLesson(scenario.lessonId) : null;
    const isChat = scenario.try.kind === 'chat';
    return (
        <article className="flex min-w-0 flex-col gap-2 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4" data-testid="scenario-card" data-scenario={scenario.id}>
            <h3 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</h3>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t(keys.desc, '')}</p>
            {lesson && onOpenLesson && (
                <button type="button" onClick={() => onOpenLesson(lesson.id)} data-testid="scenario-lesson"
                    className={cx('inline-flex min-w-0 items-center gap-1.5 self-start rounded-[var(--ui-radius-sm)] text-left text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', TEXT_XS)}>
                    <BookOpen aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="truncate">{t('learn_hub.scenario.lesson', 'Lesson: {lesson}', { lesson: t(lesson.titleKey, lesson.titleFallback) })}</span>
                </button>
            )}
            <div className="mt-auto pt-1">
                <Button size="sm" icon={isChat ? MessageSquare : ArrowRight} onClick={() => onTry(scenario, prompt)} data-testid="scenario-try"
                    title={isChat ? t('learn_hub.scenario.try_chat_title', 'Opens a new chat with the prompt typed in. Nothing is sent until you press Enter.') : t('learn_hub.scenario.try_route_title', 'Opens the page where you do this.')}>
                    {t('learn_hub.scenario.try', 'Try it')}
                </Button>
            </div>
        </article>
    );
}
