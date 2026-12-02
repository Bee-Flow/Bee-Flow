// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { TOUR_STEPS, filterStepsForAudience, filterStepsForUser } from './tourSteps';

/**
 * The intro tour shows each person only the steps for what they may see and use: Studio for someone who builds,
 * the create-an-agent steps for someone who may make agents, none of Studio on a phone or in simple mode, and the
 * Learning Center only where the organisation has it. What is left is the whole tour, so its count is honest.
 */
const ids = (user: Parameters<typeof filterStepsForUser>[1], audience: Parameters<typeof filterStepsForAudience>[2] = {}) =>
    filterStepsForAudience(TOUR_STEPS, user, audience).map((s) => s.id);

const CREATE = ['createIntro', 'createType', 'createSubmit', 'createDone'];
const STUDIO = ['agentsEditor', 'knowledge'];
const withLearning = { can: (id: string) => id === 'learning_center' };

describe('the intro tour for one person', () => {
    it('gives a member who builds nothing no Studio and no agent to create', () => {
        const shown = ids({ id: 'u1', permissions: ['use_chat'] }, withLearning);
        for (const id of [...STUDIO, ...CREATE]) expect(shown).not.toContain(id);
        expect(shown[0]).toBe('welcome');
        expect(shown[shown.length - 1]).toBe('done');
    });

    it('lets someone who may create agents create one', () => {
        const shown = ids({ id: 'u1', permissions: ['create_agents'] }, withLearning);
        for (const id of [...STUDIO, ...CREATE]) expect(shown).toContain(id);
    });

    it('shows Studio, but no agent to create, to someone who only builds skills', () => {
        const shown = ids({ id: 'u1', permissions: ['manage_skills'] }, withLearning);
        for (const id of STUDIO) expect(shown).toContain(id);
        for (const id of CREATE) expect(shown).not.toContain(id);
    });

    it('leaves Studio out on a phone and in simple mode, where there is none', () => {
        const admin = { id: 'u1', isAdmin: true };
        for (const shown of [ids(admin, { ...withLearning, isMobile: true }), ids({ ...admin, simpleMode: true }, withLearning)]) {
            for (const id of [...STUDIO, ...CREATE]) expect(shown).not.toContain(id);
        }
        expect(ids(admin, withLearning)).toEqual(expect.arrayContaining([...STUDIO, ...CREATE]));
    });

    it('ends without naming the Learning Center where the organisation does not have it', () => {
        const shown = filterStepsForAudience(TOUR_STEPS, { id: 'u1' }, { can: () => false });
        const last = shown[shown.length - 1];
        expect(last.id).toBe('donePlain');
        expect(`${last.bodyFallback}`).not.toMatch(/Learning Center/);
        expect(shown.filter((s) => s.id === 'done' || s.id === 'donePlain')).toHaveLength(1);
    });

    it('skips, rather than centres, a spotlight whose element is not on screen', () => {
        for (const step of TOUR_STEPS) if (step.target) expect(step.optional, step.id).toBe(true);
    });
});
