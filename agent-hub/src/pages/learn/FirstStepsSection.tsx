import { Circle, CircleCheck, Loader2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import type { FirstStepsState } from './useFirstSteps';
import { LearnSection } from './LearnSection';

/**
 * "First steps": the checklist of the learner's role, with how far they are ("3/7"). A step ticks itself: when the
 * lesson behind it is complete, or when the product can see it was done. "Show me" opens that lesson.
 */
export function FirstStepsSection({ state, onShowMe }: { state: FirstStepsState; onShowMe: (lessonId: string) => void }) {
    const { t } = useTranslation();
    const { steps, isDone, done, total, checking } = state;
    if (!total) return null;
    const progress = (
        <span className={cx('inline-flex items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="first-steps-progress">
            {checking && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
            {t('learn_hub.first_steps.progress', '{done}/{total} done', { done, total })}
        </span>
    );
    return (
        <LearnSection id="first-steps" title={t('learn_hub.first_steps.title', 'First steps')} aside={progress}>
            <ol className="m-0 flex list-none flex-col rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0" data-testid="first-steps">
                {steps.map((s) => {
                    const ticked = isDone(s);
                    return (
                        <li key={s.checkId} data-testid="first-step" data-done={ticked ? 'true' : 'false'}
                            className="flex items-center gap-3 border-t border-[var(--ui-border)] px-4 py-2.5 first:border-t-0">
                            {ticked
                                ? <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-[var(--learn-complete)]" />
                                : <Circle aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-subtle)]" />}
                            <span className={cx('min-w-0 flex-1', TEXT_SM, ticked ? 'text-[var(--ui-text-muted)]' : 'text-[var(--ui-text)]')}>
                                {t(s.labelKey, s.labelFallback)}
                                <span className="sr-only">{ticked ? ` (${t('learn_hub.first_steps.done', 'done')})` : ''}</span>
                            </span>
                            {s.lessonId && !ticked && (
                                <Button size="sm" variant="ghost" onClick={() => onShowMe(s.lessonId as string)}>{t('learn_hub.first_steps.show_me', 'Show me')}</Button>
                            )}
                        </li>
                    );
                })}
            </ol>
        </LearnSection>
    );
}
