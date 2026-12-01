// The addresses inside the Learning Center: /app/settings/learning is the overview, and review, achievements and
// each course have one below it, so Back goes one step back and a course can be linked.
import type { LearningNavTarget } from './learning.types';

const ROOT = '/app/settings/learning';
const VIEWS = ['review', 'achievements'] as const;

/** What an address shows: the overview for anything that is not a step of its own. */
export function learningTargetOf(pathname: string): LearningNavTarget {
    if (!pathname.startsWith(`${ROOT}/`)) return { view: 'overview' };
    const step = pathname.slice(ROOT.length + 1).split('/')[0];
    if (!step) return { view: 'overview' };
    const view = VIEWS.find((v) => v === step);
    return view ? { view } : { view: 'course', courseId: decodeURIComponent(step) };
}

export function learningPath({ view, courseId }: LearningNavTarget): string {
    if (view === 'course' && courseId) return `${ROOT}/${encodeURIComponent(courseId)}`;
    return VIEWS.some((v) => v === view) ? `${ROOT}/${view}` : ROOT;
}
