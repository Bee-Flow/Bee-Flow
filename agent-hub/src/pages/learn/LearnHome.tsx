import { useMemo, useState } from 'react';
import { tryScenario } from '@/components/onboarding/learnHelp/learnActions';
import { visibleScenarios, type Scenario } from '@/components/onboarding/scenarios';
import { useTranslation } from '@/hooks/useTranslation';
import { FilterChip } from '@/ui/FilterChip';
import { SearchField } from '@/ui/fields';
import OverviewView, { ContinueHero } from '../settings/learning/OverviewView';
import { AssignedList } from './AssignedList';
import { ExamplesSection } from './ExamplesSection';
import { FirstStepsSection } from './FirstStepsSection';
import { isLearningRole } from './firstSteps';
import { LearnSection } from './LearnSection';
import { RoleSection } from './RoleSection';
import { useFirstSteps } from './useFirstSteps';
import type { LearningCenterState } from './useLearningCenter';
import type { LearningCenterUser } from './learnPage.types';

/**
 * The Learning Center's home, top to bottom: Continue (the next lesson on the learner's path, what is due for review
 * and what an administrator assigned), Your role, First steps, Examples, and every course with a search over them.
 */
interface LearnHomeProps {
    user: LearningCenterUser;
    s: LearningCenterState;
    onOpenCourse: (courseId: string) => void;
    /** Goes to an address in the app (a route example's "Try it"). */
    navigate: (path: string) => void;
    /** The scenario library; the generated one unless a host hands another. */
    scenarios?: readonly Scenario[];
}

export function LearnHome({ user, s, onOpenCourse, navigate, scenarios }: LearnHomeProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [onlyAvailable, setOnlyAvailable] = useState(false);
    const role = isLearningRole(s.path) ? s.path : null;
    const firstSteps = useFirstSteps(role ?? 'everyday', user, s.hasFeature, s.completedMap);
    const examples = useMemo(() => visibleScenarios(user, s.hasFeature, {}, scenarios), [user, s.hasFeature, scenarios]);
    const onTry = (scenario: Scenario, prompt: string) => tryScenario(scenario, prompt, { navigate });

    const courseTools = (
        <div className="flex flex-wrap items-center gap-2">
            <SearchField value={query} onChange={setQuery} label={t('learn.rail.search', 'Search lesson, course or badge…')} wrapperClassName="w-72" />
            <FilterChip label={t('learn.rail.filter_available', 'Available')} selected={onlyAvailable} onChange={setOnlyAvailable} />
        </div>
    );

    return (
        <div className="flex flex-col gap-8" data-testid="learn-home">
            <LearnSection id="continue" title={t('learn_hub.continue.title', 'Continue')}>
                <ContinueHero t={t} target={s.continueTarget} reviewDue={s.reviewDue} reviewBuilding={s.reviewBuilding}
                    onStartLesson={s.startLesson} onStartReview={s.startReview} />
                <AssignedList assignments={s.assignments} onOpenCourse={onOpenCourse} />
            </LearnSection>
            <RoleSection path={s.path} onPick={s.onPickPath} />
            <FirstStepsSection state={firstSteps} onShowMe={s.openLesson} />
            <ExamplesSection scenarios={examples} role={role} onTry={onTry} onOpenLesson={s.openLesson} />
            <LearnSection id="courses" title={t('learn_hub.courses.title', 'All courses')} aside={courseTools}>
                <OverviewView t={t} user={user} hasFeature={s.hasFeature} courses={s.courses} lessonsOf={s.lessonsOf}
                    completedMap={s.completedMap} isLocked={s.isLocked} isComplete={s.isComplete} lockedReasonFor={s.lockedReasonFor}
                    path={role} onOpenCourse={onOpenCourse} query={query} onlyAvailable={onlyAvailable} />
            </LearnSection>
        </div>
    );
}
