/**
 * Team learning: an admin assigns courses and learning paths, follows the team's progress on them, and exports
 * the training record. Mounted by routes/ai/learning.js under /ai/learning, so the Learning Center module and
 * capability gates of that mount apply.
 *
 *   GET  /assignments          admin: the assignments with how many people stand where, plus what can be assigned
 *                              (built-in courses, the organisation's own published courses, the paths) and to whom
 *                              (the organisation's groups)
 *   POST /assignments          admin: assign a course or a path to everyone or one group, with an optional due date
 *   POST /assignments/remove   admin: remove one assignment ({ id }); the progress people made stays theirs
 *   GET  /assignments/mine     any member: the assignments that reach them, with their status ("Assigned to you")
 *   GET  /training-record      admin: the training record (AI literacy, EU AI Act art. 4) as CSV or PDF
 *
 * Admin routes run on req.primaryOrgId (requirePrimaryOrgAdmin: the admin's own organisation; a platform admin's
 * `?orgId`), never an id from the body. The store scopes every read and write on that organisation, so an id of
 * another organisation is simply not found (404). Removal names the assignment in the body rather than the path.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { LearningAssignmentStore, NewAssignment } from '../../stores/learningAssignmentStore.mts';
import { myAssignments, teamAssignmentProgress, type CourseRef, type ProgressMap, type VisibleByCourse } from '../../learning/assignments.mts';
import { LEARNING_PATHS } from '../../learning/learningPaths.mts';
import { sendTrainingRecord, trainingRecordFile, type RecordQuery, type TrainingRecordFile } from '../../usecases/trainingRecordFile.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { HttpError } = nodeRequire('../../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf, queryOf } = nodeRequire('../../core/http/schemaParts.js') as {
    bodyOf: <S extends import('zod').ZodRawShape>(shape: S, subject?: string) => import('zod').ZodType;
    queryOf: <S extends import('zod').ZodRawShape>(shape: S, subject?: string) => import('zod').ZodType;
};
const { z } = nodeRequire('../../utils/zod.js') as { z: typeof import('zod').z };
const { perUserRateLimit } = nodeRequire('../../utils/perUserRateLimit.js') as {
    perUserRateLimit: (opts: { windowMs: number; max: number; name: string }) => RequestHandler;
};

// `orgId` is the organisation a platform admin chose in the admin dashboard; requirePrimaryOrgAdmin reads it and
// refuses it from anyone else.
const orgIdField = { orgId: z.string().max(80).optional() };
const OrgQuery = queryOf(orgIdField, 'The learning assignments');
const NoQuery = queryOf({}, 'Your assignments');

const AssignBody = bodyOf({
    targetType: z.enum(['course', 'path'], { error: () => 'targetType is "course" or "path".' }),
    targetId: z.string({ error: () => 'targetId names the course or path to assign.' }).trim().min(1, 'targetId names the course or path to assign.').max(80),
    audienceType: z.enum(['everyone', 'group'], { error: () => 'audienceType is "everyone" or "group".' }),
    groupId: z.string().trim().min(1).max(80).nullable().optional(),
    dueDate: z.iso.date({ error: () => 'dueDate is a date written as YYYY-MM-DD.' }).nullable().optional(),
    remind: z.boolean({ error: () => 'remind is true or false.' }).optional(),
}, 'Assigning training');

const RemoveBody = bodyOf({
    id: z.string({ error: () => 'id names the assignment to remove.' }).trim().min(1, 'id names the assignment to remove.').max(80),
}, 'Removing an assignment');

const RecordQuerySchema = queryOf({
    ...orgIdField,
    format: z.enum(['csv', 'pdf'], { error: () => 'format is "csv" or "pdf".' }),
    from: z.iso.date({ error: () => 'from is a date written as YYYY-MM-DD.' }).optional(),
    to: z.iso.date({ error: () => 'to is a date written as YYYY-MM-DD.' }).optional(),
    // The language the admin reads the dashboard in: the file's headings and statuses follow it.
    locale: z.string().max(16).optional(),
}, 'The training record');

type SessionUser = { id: string; organizationId?: string | null; preferredLocale?: string | null };
type AdminReq<B = unknown> = Request<Record<string, string>, unknown, B> & { primaryOrgId?: string; session?: { user?: SessionUser } };

type OrgLearning = {
    members: Array<{ id: string; displayName: string; email: string | null; groups: string[] }>;
    courses: CourseRef[];
    groupNames: Record<string, string>;
    progressByUser: Record<string, ProgressMap>;
    visibleByUser: Record<string, Record<string, string[]>>;
};

export interface LearningTeamDeps {
    store?: () => LearningAssignmentStore;
    loadOrgLearning?: (orgId: string) => Promise<OrgLearning>;
    forgetOrgOverview?: (orgId: string) => void;
    /** The built-in courses plus the organisation's own published ones. */
    orgCourses?: (orgId: string) => Promise<CourseRef[]>;
    /** The ids and names of the organisation's groups. */
    orgGroups?: (orgId: string) => Promise<Record<string, string>>;
    /** The learner's own group ids, progress and visible lessons. */
    learner?: (req: AdminReq) => Promise<{ groups: string[]; progress: ProgressMap; visible: VisibleByCourse }>;
    recordFile?: TrainingRecordFile;
    requireAuth?: RequestHandler;
    requirePrimaryOrgAdmin?: () => RequestHandler;
}

function adminOrg(req: AdminReq): { orgId: string; actorId: string } {
    const orgId = req.primaryOrgId;
    const actorId = req.session?.user?.id;
    if (!orgId || !actorId) throw new HttpError(403, 'org_admin_required', 'Organization admin access required');
    return { orgId, actorId };
}

function realStore(): LearningAssignmentStore {
    return (nodeRequire('../../stores/learningAssignmentStore.mts') as typeof import('../../stores/learningAssignmentStore.mts')).learningAssignmentStore();
}

async function realOrgCourses(orgId: string): Promise<CourseRef[]> {
    const { COURSES } = nodeRequire('../../learning/courseCatalog') as { COURSES: Array<{ id: string; title: string; lessonIds?: string[] }> };
    const contentStore = nodeRequire('../../stores/learningContentStore') as { getPublishedCourses: (orgId: string) => Promise<Array<{ course: { id: string; title: string; lessonIds?: string[] } }>> };
    const own = await contentStore.getPublishedCourses(orgId).catch(() => []);
    return [
        ...COURSES.map((c) => ({ id: c.id, title: c.title, lessonIds: [...(c.lessonIds || [])], own: false })),
        ...own.map(({ course }) => ({ id: course.id, title: course.title, lessonIds: [...(course.lessonIds || [])], own: true })),
    ];
}

async function realOrgGroups(orgId: string): Promise<Record<string, string>> {
    const userStore = nodeRequire('../../stores/userStore') as { getAllGroups: () => Promise<Array<{ id: string; name?: string; organizationId?: string | null }>> };
    const groups = await userStore.getAllGroups();
    return Object.fromEntries((groups || []).filter((g) => g.organizationId === orgId).map((g) => [String(g.id), String(g.name || g.id)]));
}

async function realLearner(req: AdminReq): Promise<{ groups: string[]; progress: ProgressMap; visible: VisibleByCourse }> {
    const user = req.session?.user as SessionUser;
    const userStore = nodeRequire('../../stores/userStore') as { getUser: (id: string) => Promise<{ groups?: unknown } | null> };
    const { readServerProgress } = nodeRequire('../../learning/certificates') as { readServerProgress: (id: string) => Promise<ProgressMap> };
    const { resolveVisibleByCourse } = nodeRequire('../../learning/visibility') as {
        resolveVisibleByCourse: (o: { userId: string; orgId: string | null; session: unknown; req: unknown }) => Promise<{ visibleByCourse?: VisibleByCourse }>;
    };
    const [row, progress, { visibleByCourse }] = await Promise.all([
        userStore.getUser(user.id),
        readServerProgress(user.id),
        resolveVisibleByCourse({ userId: user.id, orgId: user.organizationId || null, session: req.session, req }),
    ]);
    let groups: unknown = row?.groups;
    if (typeof groups === 'string') {
        try { groups = JSON.parse(groups); } catch { groups = []; }
    }
    return { groups: Array.isArray(groups) ? groups.map(String) : [], progress: progress || {}, visible: visibleByCourse };
}

function pathsFor(courses: readonly CourseRef[]) {
    const known = new Set(courses.map((c) => c.id));
    return LEARNING_PATHS.map((p) => ({ id: p.id, title: p.labelFallback, titleKey: p.labelKey, courseIds: p.courseIds.filter((id) => known.has(id)) }));
}

export function createLearningTeamRouter(deps: LearningTeamDeps = {}): Router {
    const router = express.Router();
    const perms = nodeRequire('../../auth/permissions.js') as { requireAuth: RequestHandler; requirePrimaryOrgAdmin: () => RequestHandler };
    const requireAuth = deps.requireAuth || perms.requireAuth;
    const requirePrimaryOrgAdmin = deps.requirePrimaryOrgAdmin || perms.requirePrimaryOrgAdmin;
    const store = deps.store || realStore;
    const orgCourses = deps.orgCourses || realOrgCourses;
    const orgGroups = deps.orgGroups || realOrgGroups;
    const learner = deps.learner || realLearner;
    const recordFile = deps.recordFile || trainingRecordFile;
    const loadOrgLearning = deps.loadOrgLearning
        || ((orgId: string) => (nodeRequire('../../learning/orgOverview') as { loadOrgLearning: (o: string) => Promise<OrgLearning> }).loadOrgLearning(orgId));
    const forgetOrgOverview = deps.forgetOrgOverview
        || ((orgId: string) => (nodeRequire('../../learning/orgOverview') as { forgetOrgOverview: (o: string) => void }).forgetOrgOverview(orgId));
    const writeLimit = perUserRateLimit({ name: 'learning-assignments', windowMs: 60_000, max: 60 });
    const exportLimit = perUserRateLimit({ name: 'learning-training-record', windowMs: 60_000, max: 10 });

    // Registered before any '/assignments/:x'-shaped route could ever be added: 'mine' is a word, not an id.
    router.get('/assignments/mine', requireAuth, validate({ query: NoQuery }), async (req: AdminReq, res: Response) => {
        const orgId = req.session?.user?.organizationId || null;
        if (!orgId) return res.json({ assignments: [] });
        const [assignments, courses, me] = await Promise.all([store().listForOrg(orgId), orgCourses(orgId), learner(req)]);
        res.json({ assignments: myAssignments({ member: { groups: me.groups }, assignments, courses, progress: me.progress, visible: me.visible, now: Date.now() }) });
    });

    router.get('/assignments', requireAuth, requirePrimaryOrgAdmin(), validate({ query: OrgQuery }), async (req: AdminReq, res: Response) => {
        const { orgId } = adminOrg(req);
        const [data, assignments] = await Promise.all([loadOrgLearning(orgId), store().listForOrg(orgId)]);
        const team = teamAssignmentProgress({
            assignments, members: data.members, courses: data.courses, groupNames: data.groupNames,
            progressByUser: data.progressByUser, visibleByUser: data.visibleByUser, now: Date.now(),
        });
        res.json({
            assignments: team.assignments,
            courses: data.courses.map((c) => ({ id: c.id, title: c.title, own: !!c.own })),
            paths: pathsFor(data.courses),
            groups: Object.entries(data.groupNames).map(([id, name]) => ({ id, name })),
        });
    });

    router.post('/assignments', requireAuth, requirePrimaryOrgAdmin(), writeLimit, validate({ query: OrgQuery, body: AssignBody }), async (req: AdminReq<NewAssignment>, res: Response) => {
        const { orgId, actorId } = adminOrg(req);
        const input = req.body;
        if (input.targetType === 'path') {
            if (!LEARNING_PATHS.some((p) => p.id === input.targetId)) throw new HttpError(400, 'unknown_path', 'That learning path does not exist.');
        } else if (!(await orgCourses(orgId)).some((c) => c.id === input.targetId)) {
            throw new HttpError(400, 'unknown_course', 'That course does not exist in this organisation.');
        }
        if (input.audienceType === 'group') {
            if (!input.groupId) throw new HttpError(400, 'group_required', 'Choose the group to assign this to.');
            if (!Object.hasOwn(await orgGroups(orgId), input.groupId)) throw new HttpError(400, 'unknown_group', 'That group is not part of this organisation.');
        }
        const created = await store().create(orgId, input, actorId);
        if (!created) throw new HttpError(409, 'assignment_limit', 'This organisation has reached its limit of assignments. Remove one first.');
        forgetOrgOverview(orgId);
        res.status(201).json({ assignment: created });
    });

    router.post('/assignments/remove', requireAuth, requirePrimaryOrgAdmin(), writeLimit, validate({ query: OrgQuery, body: RemoveBody }), async (req: AdminReq<{ id: string }>, res: Response) => {
        const { orgId } = adminOrg(req);
        if (!(await store().remove(orgId, req.body.id))) throw new HttpError(404, 'assignment_not_found', 'Assignment not found');
        forgetOrgOverview(orgId);
        res.json({ removed: true });
    });

    router.get('/training-record', requireAuth, requirePrimaryOrgAdmin(), exportLimit, validate({ query: RecordQuerySchema }), async (req: AdminReq, res: Response) => {
        const { orgId } = adminOrg(req);
        const query = req.query as unknown as RecordQuery & { locale?: string };
        await sendTrainingRecord(res, orgId, query, query.locale || req.session?.user?.preferredLocale || 'en', recordFile);
    });

    return router;
}
