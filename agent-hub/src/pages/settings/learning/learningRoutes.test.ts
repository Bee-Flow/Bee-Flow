import { describe, expect, it } from 'vitest';
import { learningPath, learningTargetOf } from './learningRoutes';

describe('the addresses inside the Learning Center', () => {
    it.each([
        ['/app/settings/learning', { view: 'overview' }],
        ['/app/settings/learning/review', { view: 'review' }],
        ['/app/settings/learning/achievements', { view: 'achievements' }],
        ['/app/settings/learning/course-foundations', { view: 'course', courseId: 'course-foundations' }],
    ])('%s and back', (path, target) => {
        expect(learningTargetOf(path)).toEqual(target);
        expect(learningPath(target)).toBe(path);
    });

    it('reads any other address as the overview', () => {
        expect(learningTargetOf('/app/a/26f3785d')).toEqual({ view: 'overview' });
        expect(learningTargetOf('/app/settings/learning/')).toEqual({ view: 'overview' });
    });
});
