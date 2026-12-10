import { describe, expect, it } from 'vitest';
import { getActionCheck } from '@/components/onboarding/actionChecks';
import type { LessonDoc } from '@/api/lessons.types';
import { FIRST_STEPS, LEARNING_ROLES, firstStepDone, firstStepsFor, isLearningRole, lessonForCheck } from './firstSteps';

/**
 * The first steps of each role: 6 to 8 things, each a check the product can verify, shown only when the lesson that
 * teaches it is one the person may see, and ticked by that lesson or by the check.
 */

const ADMIN = { id: 'a1', isAdmin: true };
const MEMBER = { id: 'm1', permissions: [] };
const everything = () => true;

describe('the first steps', () => {
    it('every role has 6 to 8 steps, each a known check that can tick itself and a lesson that teaches it', () => {
        for (const role of LEARNING_ROLES) {
            const steps = FIRST_STEPS[role];
            expect(steps.length).toBeGreaterThanOrEqual(6);
            expect(steps.length).toBeLessThanOrEqual(8);
            for (const s of steps) {
                const check = getActionCheck(s.checkId);
                expect(check, s.checkId).toBeTruthy();
                const required = (check?.criteria || []).filter((c) => !c.optional);
                expect(required.every((c) => !c.unverifiable), `${s.checkId} has a criterion nothing can verify`).toBe(true);
                expect(lessonForCheck(s.checkId), s.checkId).toBeTruthy();
            }
        }
    });

    it('drops a step whose lesson the person may not see', () => {
        const admin = firstStepsFor('builder', ADMIN, everything).map((s) => s.checkId);
        const member = firstStepsFor('builder', MEMBER, everything).map((s) => s.checkId);
        expect(admin).toContain('agent-created');
        expect(member).not.toContain('agent-created');
        expect(member).toContain('chat-first');
    });

    it('finds the lesson by the check its action step asks for', () => {
        const lessons = [
            { id: 'a', steps: [{ id: 's', type: 'slide' }] },
            { id: 'b', steps: [{ id: 's', type: 'action', checkId: 'x' }] },
        ] as LessonDoc[];
        expect(lessonForCheck('x', lessons)?.id).toBe('b');
        expect(lessonForCheck('y', lessons)).toBeNull();
    });

    it('ticks a step when its lesson is complete or its check passed', () => {
        const step = { checkId: 'chat-first', labelKey: 'k', labelFallback: 'f', lessonId: 'lesson-1' };
        expect(firstStepDone(step, {}, new Set())).toBe(false);
        expect(firstStepDone(step, { 'lesson-1': true }, new Set())).toBe(true);
        expect(firstStepDone(step, {}, new Set(['chat-first']))).toBe(true);
        expect(firstStepDone({ ...step, lessonId: null }, { 'lesson-1': true }, new Set())).toBe(false);
    });

    it('knows the three roles', () => {
        expect(isLearningRole('builder')).toBe(true);
        expect(isLearningRole('skipped')).toBe(false);
        expect(isLearningRole('')).toBe(false);
    });
});
