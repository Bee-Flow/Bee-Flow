// "First steps": seven things worth doing in the first week, per role, each ticked by what the product can already
// tell. A step names a verified-action check (components/onboarding/actionChecks) and is ticked when the lesson that
// asks for that check is complete, or when the check passes against the learner's own workspace today. A step is
// shown only to someone who may see the lesson behind it: the lesson's gate is the promise that they can do it.
import { LESSONS, lessonVisible } from '@/components/onboarding/lessons';
import type { HasFeature, LessonDoc, LessonUser } from '@/api/lessons.types';

export type LearningRole = 'everyday' | 'builder' | 'admin';

export const LEARNING_ROLES: readonly LearningRole[] = ['everyday', 'builder', 'admin'];

export function isLearningRole(value: unknown): value is LearningRole {
    return typeof value === 'string' && (LEARNING_ROLES as readonly string[]).includes(value);
}

export interface FirstStep {
    /** The verified-action check that proves it; also the step's id. */
    checkId: string;
    labelKey: string;
    labelFallback: string;
}

const step = (checkId: string, labelFallback: string): FirstStep => ({ checkId, labelKey: `learn_hub.first_steps.${checkId}`, labelFallback });

// Only checks whose every required criterion can be verified: a step that can never tick itself is a broken promise.
const CHAT = step('chat-first', 'Start a chat and send a message');
const MEMORY = step('memory-instruction', 'Let Bee Flow remember something about how you work');
const COWORK = step('cowork-first', 'Hand a task to Cowork and let it run once');
const MFA = step('mfa-enabled', 'Turn on two-step sign-in');

export const FIRST_STEPS: Readonly<Record<LearningRole, readonly FirstStep[]>> = {
    everyday: [
        CHAT,
        step('agent-chat', 'Chat with an agent'),
        MEMORY,
        step('project-created', 'Create a project for a piece of work'),
        COWORK,
        step('appearance-personalised', 'Make the app look the way you like'),
        MFA,
    ],
    builder: [
        CHAT,
        step('agent-created', 'Create an agent of your own'),
        step('kb-with-doc', 'Create a knowledge base with a document in it'),
        step('agent-grounded', 'Give an agent knowledge to answer from'),
        step('automation-dry-run', 'Dry-run an automation'),
        COWORK,
        step('app-canvas-edited', 'Build a first screen in App Studio'),
    ],
    admin: [
        CHAT,
        MFA,
        step('invite-sent', 'Invite a colleague'),
        step('shield-configured', 'Switch on the Privacy Shield'),
        step('org-info', 'Fill in your organisation’s details'),
        step('ai-switchboard-read', 'Check which AI models your organisation uses'),
        step('compliance-onboarded', 'Run the compliance onboarding'),
    ],
};

/** The first lesson that asks for this check in an action step. */
export function lessonForCheck(checkId: string, lessons: readonly LessonDoc[] = LESSONS): LessonDoc | null {
    return lessons.find((lesson) => (lesson.steps || []).some((s) => (s as { checkId?: unknown }).checkId === checkId)) || null;
}

export interface ResolvedFirstStep extends FirstStep {
    /** The lesson that teaches it, when there is one. */
    lessonId: string | null;
}

/** The steps of a role this person may take, each with the lesson that teaches it. */
export function firstStepsFor(role: LearningRole, user: LessonUser | null | undefined, hasFeature?: HasFeature, lessons: readonly LessonDoc[] = LESSONS): ResolvedFirstStep[] {
    return FIRST_STEPS[role].flatMap((s) => {
        const lesson = lessonForCheck(s.checkId, lessons);
        if (lesson && !lessonVisible(lesson, user, hasFeature)) return [];
        return [{ ...s, lessonId: lesson?.id ?? null }];
    });
}

/** Ticked: the lesson behind it is complete, or its check passed. */
export function firstStepDone(s: ResolvedFirstStep, completedMap: Record<string, boolean>, passed: ReadonlySet<string>): boolean {
    return (!!s.lessonId && !!completedMap[s.lessonId]) || passed.has(s.checkId);
}
