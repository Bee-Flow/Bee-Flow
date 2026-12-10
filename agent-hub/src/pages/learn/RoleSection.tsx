import { getLearningPath, LEARNING_PATHS } from '@/components/onboarding/learningPaths';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Card } from '@/ui/Card';
import { cx, TEXT_SM } from '@/ui/cx';
import { PathChip } from '../settings/learning/PathChip';
import { isLearningRole, type LearningRole } from './firstSteps';
import { LearnSection } from './LearnSection';

/** A role's name: who it is for, where the path's title says what it teaches. */
export function roleLabel(t: TranslateFn, role: LearningRole): string {
    const labels: Record<LearningRole, string> = {
        everyday: t('learn_hub.role.everyday', 'Everyday user'),
        builder: t('learn_hub.role.builder', 'Builder'),
        admin: t('learn_hub.role.admin', 'Administrator'),
    };
    return labels[role];
}

/**
 * "Your role": asked once, as three choices, and from then on one line with the choice and a way to change it.
 * A role is one of the three learning paths: it orders the courses, picks the first steps and the examples, and
 * never hides anything. It is stored where the path always was (the learner's own settings, mirrored locally).
 */
export function RoleSection({ path, onPick }: { path: string; onPick: (pathId: string) => Promise<void> }) {
    const { t } = useTranslation();
    const role = isLearningRole(path) ? path : null;
    if (role) {
        const def = getLearningPath(role);
        return (
            <LearnSection id="role" title={t('learn_hub.role.title', 'Your role')}>
                <div className="flex flex-wrap items-center gap-3" data-testid="learn-role-chosen" data-role={role}>
                    <span className={cx('text-[var(--ui-text)]', TEXT_SM)}>
                        <span className="font-semibold">{roleLabel(t, role)}</span>
                        {def && <span className="text-[var(--ui-text-muted)]">{' · '}{t(def.descKey, def.descFallback)}</span>}
                    </span>
                    <PathChip t={t} path={role} onPick={onPick} />
                </div>
            </LearnSection>
        );
    }
    return (
        <LearnSection id="role" title={t('learn_hub.role.title', 'Your role')}
            description={t('learn_hub.role.ask', 'What do you mostly do in Bee Flow? Your answer orders the courses and picks your first steps and examples. You can change it at any time, and nothing is hidden.')}>
            <div className="grid gap-3 sm:grid-cols-3" role="group" aria-label={t('learn_hub.role.title', 'Your role')} data-testid="learn-role-choice">
                {LEARNING_PATHS.filter((p) => isLearningRole(p.id)).map((p) => (
                    <Card key={p.id} title={roleLabel(t, p.id as LearningRole)} description={t(p.descKey, p.descFallback)} onSelect={() => { void onPick(p.id); }} />
                ))}
            </div>
        </LearnSection>
    );
}
