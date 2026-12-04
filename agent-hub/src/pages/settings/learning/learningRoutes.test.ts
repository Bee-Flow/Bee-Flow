import { describe, expect, it } from 'vitest';
import { learningPath, learningTargetOf } from './learningRoutes';

describe('the addresses inside the Learning Center', () => {
    it.each([
        ['/app/learn', { view: 'overview' }],
        ['/app/learn/review', { view: 'review' }],
        ['/app/learn/achievements', { view: 'achievements' }],
        ['/app/learn/course-foundations', { view: 'course', courseId: 'course-foundations' }],
    ])('%s and back', (path, target) => {
        expect(learningTargetOf(path)).toEqual(target);
        expect(learningPath(target)).toBe(path);
    });

    it('reads any other address as the overview', () => {
        expect(learningTargetOf('/app/a/26f3785d')).toEqual({ view: 'overview' });
        expect(learningTargetOf('/app/learn/')).toEqual({ view: 'overview' });
    });
});
