import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { runActionCheck } from '@/components/onboarding/actionChecks';
import { READ_ONCE } from '@/api/queries/readOnce';
import type { HasFeature, LessonUser } from '@/api/lessons.types';
import { firstStepDone, firstStepsFor, type LearningRole, type ResolvedFirstStep } from './firstSteps';

export interface FirstStepsState {
    steps: ResolvedFirstStep[];
    isDone: (s: ResolvedFirstStep) => boolean;
    done: number;
    total: number;
    /** The checks are still being asked. */
    checking: boolean;
}

const NO_PASSES: ReadonlySet<string> = new Set();

/**
 * The first steps of a role with their ticks. A step whose lesson is already complete is ticked without asking;
 * the others ask their check once per visit (the same user-scoped reads the features use). A check that cannot be
 * reached leaves its step open.
 */
export function useFirstSteps(role: LearningRole | null, user: LessonUser | null | undefined, hasFeature: HasFeature | undefined, completedMap: Record<string, boolean>): FirstStepsState {
    const steps = useMemo(() => (role ? firstStepsFor(role, user, hasFeature) : []), [role, user, hasFeature]);
    const pending = useMemo(() => steps.filter((s) => !(s.lessonId && completedMap[s.lessonId])).map((s) => s.checkId), [steps, completedMap]);
    const checks = useQuery<string[], Error>({
        queryKey: ['learning', 'first-steps', user?.id ?? null, pending],
        queryFn: async () => {
            const results = await Promise.all(pending.map((id) => runActionCheck(id, { user, hasFeature })));
            return pending.filter((_, i) => results[i].allPassed);
        },
        enabled: pending.length > 0,
        ...READ_ONCE,
    });
    const passed = useMemo(() => (checks.data ? new Set(checks.data) : NO_PASSES), [checks.data]);
    const isDone = (s: ResolvedFirstStep) => firstStepDone(s, completedMap, passed);
    return { steps, isDone, done: steps.filter(isDone).length, total: steps.length, checking: checks.isFetching };
}
