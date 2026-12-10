// The scenario library ("Examples" in the Learning Center, and up to three per surface in its help panel), typed.
// The data is GENERATED (./generated/scenarios.js) from the authored curriculum; its copy lives in the dictionary
// under learn.scenario.<id>.title / .desc / .prompt. A scenario is shown only to someone who passes its gate and,
// when it names a lesson, may see that lesson: the same promise a lesson's gate makes (lessons.lessonVisible).
import { SCENARIOS as GENERATED_SCENARIOS, SURFACE_LESSONS as GENERATED_SURFACE_LESSONS } from './generated/scenarios';
import { getLesson, lessonVisible } from './lessons';
import type { HasFeature, LessonDoc, LessonGate, LessonUser } from '../../api/lessons.types';

type ScenarioRole = 'everyday' | 'builder' | 'admin';

export const SCENARIO_SURFACES = ['chat', 'documents', 'agents', 'automations', 'apps', 'meetings', 'knowledge', 'admin'] as const;
export type ScenarioSurface = typeof SCENARIO_SURFACES[number];

type ScenarioTry = { kind: 'chat' } | { kind: 'route'; path: string };

export interface Scenario {
    id: string;
    role: ScenarioRole;
    surface: ScenarioSurface;
    lessonId?: string;
    gate?: Pick<LessonGate, 'permission' | 'feature'>;
    try: ScenarioTry;
}

export const SCENARIOS: readonly Scenario[] = GENERATED_SCENARIOS as readonly Scenario[];

export const SURFACE_LESSONS: Readonly<Record<ScenarioSurface, readonly string[]>> = GENERATED_SURFACE_LESSONS as Readonly<Record<ScenarioSurface, readonly string[]>>;

/** The dictionary keys of a scenario's copy. */
export function scenarioKeys(id: string): { title: string; desc: string; prompt: string } {
    const base = `learn.scenario.${id}`;
    return { title: `${base}.title`, desc: `${base}.desc`, prompt: `${base}.prompt` };
}

export function isScenarioSurface(value: unknown): value is ScenarioSurface {
    return typeof value === 'string' && (SCENARIO_SURFACES as readonly string[]).includes(value);
}

/** Whether this person may see the scenario: its own gate, and the lesson it links to. */
export function scenarioVisible(scenario: Scenario, user: LessonUser | null | undefined, hasFeature?: HasFeature): boolean {
    if (!lessonVisible({ id: scenario.id, gate: scenario.gate || {} } as LessonDoc, user, hasFeature)) return false;
    if (!scenario.lessonId) return true;
    const lesson = getLesson(scenario.lessonId);
    return !lesson || lessonVisible(lesson, user, hasFeature);
}

export interface ScenarioFilter {
    role?: ScenarioRole | null;
    surface?: ScenarioSurface | null;
}

/** The scenarios this person may see, narrowed to a role and a surface when given; the library's order is kept. */
export function visibleScenarios(
    user: LessonUser | null | undefined,
    hasFeature: HasFeature | undefined,
    { role = null, surface = null }: ScenarioFilter = {},
    list: readonly Scenario[] = SCENARIOS,
): Scenario[] {
    return list.filter((s) => (!role || s.role === role) && (!surface || s.surface === surface) && scenarioVisible(s, user, hasFeature));
}

/** The lessons of a surface's help panel that this person may see. */
export function surfaceLessons(
    surface: ScenarioSurface,
    user: LessonUser | null | undefined,
    hasFeature: HasFeature | undefined,
    table: Readonly<Partial<Record<ScenarioSurface, readonly string[]>>> = SURFACE_LESSONS,
): LessonDoc[] {
    return (table[surface] || [])
        .map((id) => getLesson(id))
        .filter((lesson): lesson is LessonDoc => !!lesson && lessonVisible(lesson, user, hasFeature));
}
