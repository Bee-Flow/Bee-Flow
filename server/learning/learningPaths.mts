/**
 * The learning paths, server side: which built-in courses each path holds, so an admin can assign a whole path
 * and the server can tell which courses that means.
 *
 * The Learning Center home (agent-hub/src/components/onboarding/learningPaths.ts) orders its courses by the same
 * lists, generated from the curriculum into agent-hub/src/components/onboarding/generated/pathOrder.js.
 * learningPaths.test.js fails when the two drift apart. On the client a path only reorders; here it is the
 * set of courses an assignment of that path asks for.
 */

export interface LearningPathDef {
    id: string;
    labelKey: string;
    labelFallback: string;
    courseIds: readonly string[];
}

export const LEARNING_PATHS: readonly LearningPathDef[] = Object.freeze([
    Object.freeze({
        id: 'everyday', labelKey: 'learn.path.everyday', labelFallback: 'Everyday work',
        courseIds: Object.freeze([
            'course-foundations', 'course-prompting', 'course-privacy-everyday', 'course-power',
            'course-cowork', 'course-research', 'course-meeting-notes',
        ]),
    }),
    Object.freeze({
        id: 'builder', labelKey: 'learn.path.builder', labelFallback: 'Build agents & automations',
        courseIds: Object.freeze([
            'course-build-agent', 'course-agent-knowledge', 'course-skills-automation', 'course-automations-mastery',
            'course-automations-production', 'course-data-and-forms', 'course-apps', 'course-playbooks-solutions',
            'course-hive-master',
        ]),
    }),
    Object.freeze({
        id: 'admin', labelKey: 'learn.path.admin', labelFallback: 'Run the workspace',
        courseIds: Object.freeze([
            'course-admin-essentials', 'course-admin-privacy-shield', 'course-admin-trust', 'course-admin-operations',
        ]),
    }),
]);

export function getLearningPath(pathId: string | null | undefined): LearningPathDef | null {
    return LEARNING_PATHS.find((p) => p.id === pathId) || null;
}
