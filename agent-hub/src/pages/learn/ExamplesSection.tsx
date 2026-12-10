import { useMemo, useState } from 'react';
import { surfaceLabel } from '@/components/onboarding/learnHelp/LearnHelpPanel';
import { ScenarioCard } from '@/components/onboarding/learnHelp/ScenarioCard';
import { SCENARIO_SURFACES, isScenarioSurface, type Scenario, type ScenarioSurface } from '@/components/onboarding/scenarios';
import { useTranslation } from '@/hooks/useTranslation';
import { FilterChip } from '@/ui/FilterChip';
import { Select } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import { LEARNING_ROLES, type LearningRole } from './firstSteps';
import { LearnSection } from './LearnSection';
import { roleLabel } from './RoleSection';

/**
 * "Examples": the scenario library, real work to copy, narrowed by role (the learner's own to start with) and by
 * the part of the app it happens in. `scenarios` is already what this person may see.
 */
interface ExamplesSectionProps {
    scenarios: readonly Scenario[];
    role: LearningRole | null;
    onTry: (scenario: Scenario, prompt: string) => void;
    onOpenLesson: (lessonId: string) => void;
}

export function ExamplesSection({ scenarios, role, onTry, onOpenLesson }: ExamplesSectionProps) {
    const { t } = useTranslation();
    // null: every role. The learner's own role is the first filter, until they choose another.
    const [pickedRole, setPickedRole] = useState<LearningRole | null | undefined>(undefined);
    const roleFilter = pickedRole === undefined ? role : pickedRole;
    const [surface, setSurface] = useState<ScenarioSurface | null>(null);
    const surfaces = useMemo(() => SCENARIO_SURFACES.filter((s) => scenarios.some((x) => x.surface === s)), [scenarios]);
    const shown = scenarios.filter((s) => (!roleFilter || s.role === roleFilter) && (!surface || s.surface === surface));
    if (!scenarios.length) return null;
    const filters = (
        <div className="flex flex-wrap items-center gap-2" data-testid="examples-filters">
            <FilterChip label={t('learn_hub.examples.all_roles', 'All roles')} selected={!roleFilter} onChange={() => setPickedRole(null)} />
            {LEARNING_ROLES.map((r) => (
                <FilterChip key={r} label={roleLabel(t, r)} selected={roleFilter === r} onChange={(on) => setPickedRole(on ? r : null)} />
            ))}
            <Select value={surface ?? ''} aria-label={t('learn_hub.examples.surface', 'Part of the app')} wrapperClassName="w-48"
                onChange={(e) => setSurface(isScenarioSurface(e.target.value) ? e.target.value : null)} data-testid="examples-surface">
                <option value="">{t('learn_hub.examples.all_surfaces', 'Everywhere')}</option>
                {surfaces.map((s) => <option key={s} value={s}>{surfaceLabel(t, s)}</option>)}
            </Select>
        </div>
    );
    return (
        <LearnSection id="examples" title={t('learn_hub.examples.title', 'Examples')}
            description={t('learn_hub.examples.desc', 'Real work to copy. Try it opens the place to do it, or a new chat with the prompt typed in for you to check before sending.')}>
            {filters}
            {shown.length === 0 ? (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('learn_hub.examples.none', 'No examples match these filters.')}</p>
            ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="examples-grid">
                    {shown.map((s) => <ScenarioCard key={s.id} scenario={s} onTry={onTry} onOpenLesson={onOpenLesson} />)}
                </div>
            )}
        </LearnSection>
    );
}
