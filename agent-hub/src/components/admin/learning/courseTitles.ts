// The title of a course or a learning path in the reader's language: a built-in course or path through its catalogue
// key, an organisation's own course as its author wrote it.

import { getCourse } from '@/components/onboarding/courses';
import { getLearningPath } from '@/components/onboarding/learningPaths';
import type { TranslateFn } from '@/hooks/useTranslation';

export function courseTitle(courseId: string, fallback: string, t: TranslateFn): string {
    const course = getCourse(courseId);
    return course?.titleKey ? t(course.titleKey, course.titleFallback || fallback) : fallback;
}

export function pathTitle(pathId: string, fallback: string, t: TranslateFn): string {
    const path = getLearningPath(pathId);
    return path ? t(path.titleKey, path.titleFallback) : fallback;
}

/** The title of what an assignment names. */
export function targetTitle(target: { targetType: 'course' | 'path'; targetId: string; targetTitle: string }, t: TranslateFn): string {
    return target.targetType === 'path'
        ? pathTitle(target.targetId, target.targetTitle, t)
        : courseTitle(target.targetId, target.targetTitle, t);
}
