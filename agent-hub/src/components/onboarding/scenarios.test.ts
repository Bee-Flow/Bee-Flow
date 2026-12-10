import { describe, expect, it } from 'vitest';
import { LESSONS } from './lessons';
import { SCENARIOS, SCENARIO_SURFACES, SURFACE_LESSONS, isScenarioSurface, scenarioKeys, scenarioVisible, surfaceLessons, visibleScenarios, type Scenario } from './scenarios';

/**
 * The typed scenario library: who may see a scenario (its own gate, and the lesson it links to), the filters of the
 * Examples section, and the lessons of a surface's help panel. The library itself is generated; these tests run on
 * a small fixture, plus one check that the generated file keeps the contract.
 */

const MEMBER = { id: 'm1', permissions: ['use_agents'] };
const ADMIN = { id: 'a1', isAdmin: true };
const everything = () => true;
const nothing = () => false;

const gatedLesson = LESSONS.find((l) => typeof l.gate?.permission === 'string' && l.gate.permission !== 'use_agents' && !l.gate.feature && !l.gate.permissionsAll);
const openLesson = LESSONS.find((l) => !l.gate?.permission && !l.gate?.feature && !l.gate?.permissionsAll);

const FIXTURE: Scenario[] = [
    { id: 'plain-chat', role: 'everyday', surface: 'chat', try: { kind: 'chat' } },
    { id: 'needs-agents', role: 'builder', surface: 'agents', gate: { permission: 'manage_agents' }, try: { kind: 'route', path: '/app/agent-wizard' } },
    { id: 'needs-automations', role: 'builder', surface: 'automations', gate: { feature: 'automations' }, try: { kind: 'route', path: '/app/studio/automations' } },
    { id: 'gated-lesson', role: 'admin', surface: 'admin', lessonId: gatedLesson?.id, try: { kind: 'route', path: '/app/admin' } },
];

describe('scenario visibility', () => {
    it('hides a scenario whose permission or feature the person lacks', () => {
        expect(visibleScenarios(MEMBER, everything, {}, FIXTURE).map((s) => s.id)).toEqual(['plain-chat', 'needs-automations']);
        expect(visibleScenarios(MEMBER, nothing, {}, FIXTURE).map((s) => s.id)).toEqual(['plain-chat']);
        expect(visibleScenarios(ADMIN, everything, {}, FIXTURE).map((s) => s.id)).toEqual(['plain-chat', 'needs-agents', 'needs-automations', 'gated-lesson']);
    });

    it('hides a scenario whose linked lesson the person may not see, as the lesson is hidden', () => {
        expect(gatedLesson).toBeTruthy();
        expect(scenarioVisible(FIXTURE[3], MEMBER, everything)).toBe(false);
        expect(scenarioVisible(FIXTURE[3], ADMIN, everything)).toBe(true);
        // A lesson the catalog does not hold (yet) does not hide the scenario.
        expect(scenarioVisible({ ...FIXTURE[0], lessonId: 'no-such-lesson' }, MEMBER, everything)).toBe(true);
    });

    it('narrows to a role and a surface, keeping the library\'s order', () => {
        expect(visibleScenarios(ADMIN, everything, { role: 'builder' }, FIXTURE).map((s) => s.id)).toEqual(['needs-agents', 'needs-automations']);
        expect(visibleScenarios(ADMIN, everything, { surface: 'chat' }, FIXTURE).map((s) => s.id)).toEqual(['plain-chat']);
        expect(visibleScenarios(ADMIN, everything, { role: 'everyday', surface: 'admin' }, FIXTURE)).toEqual([]);
    });
});

describe('surface lessons', () => {
    it('lists the lessons of a surface this person may see, in the table\'s order, skipping unknown ids', () => {
        expect(gatedLesson && openLesson).toBeTruthy();
        const table = { chat: [openLesson!.id, 'no-such-lesson', gatedLesson!.id] };
        expect(surfaceLessons('chat', ADMIN, everything, table).map((l) => l.id)).toEqual([openLesson!.id, gatedLesson!.id]);
        expect(surfaceLessons('chat', MEMBER, everything, table).map((l) => l.id)).toEqual([openLesson!.id]);
        expect(surfaceLessons('documents', ADMIN, everything, table)).toEqual([]);
    });
});

describe('the contract', () => {
    it('names the copy of a scenario under learn.scenario.<id>', () => {
        expect(scenarioKeys('x')).toEqual({ title: 'learn.scenario.x.title', desc: 'learn.scenario.x.desc', prompt: 'learn.scenario.x.prompt' });
    });

    it('the generated library holds only known roles, surfaces and try kinds, and a table entry for every surface', () => {
        expect(isScenarioSurface('chat')).toBe(true);
        expect(isScenarioSurface('studio')).toBe(false);
        for (const s of SCENARIOS) {
            expect(['everyday', 'builder', 'admin']).toContain(s.role);
            expect(isScenarioSurface(s.surface)).toBe(true);
            if (s.try.kind === 'route') expect(s.try.path.startsWith('/app')).toBe(true);
            else expect(s.try.kind).toBe('chat');
        }
        for (const surface of SCENARIO_SURFACES) expect(Array.isArray(SURFACE_LESSONS[surface])).toBe(true);
    });
});
