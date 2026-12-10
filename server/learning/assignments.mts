/**
 * Learning assignments: who an assignment reaches, and how far each of them is.
 *
 * Pure functions over the members, their progress blobs and the assignments (stores/learningAssignmentStore.mts),
 * so the admin overview (orgOverview.js), the learner's own list, the training record and the reminder job all
 * answer the same question the same way.
 *
 * Status of one assigned course for one person:
 *   - `done`         every lesson of the course that person can open is finished, counting a lesson only from the
 *                    day it joined the course (`courseCompletion`, lessonAdditions.mts), so a lesson added later
 *                    does not undo a past completion; `completedAt` is when the last counted lesson was finished;
 *   - `overdue`      not done and the due date has passed (the due date counts as a whole day, UTC);
 *   - `in_progress`  at least one of those lessons is finished or has answered steps;
 *   - `not_started`  nothing yet;
 *   - `unavailable`  the person can open none of the course's lessons (their role or the plan hides them), so they
 *                    cannot finish it. Reported, never counted as overdue: a course nobody can open is not a gap
 *                    in someone's training.
 * `score` is the share of answered quiz questions in the course that were right the first time, as a percentage,
 * or null when no quiz question was answered.
 */

import { createRequire } from 'node:module';
import type { LearningAssignment } from '../stores/learningAssignmentStore.mts';
import { getLearningPath } from './learningPaths.mts';
import { LESSON_ADDED_ON } from './lessonAdditions.mts';

const nodeRequire = createRequire(import.meta.url);

type StepState = { status?: string; attempts?: number; answeredAt?: string; choiceIds?: unknown; wrongChoiceIds?: unknown } | null | undefined;
type LessonEntry = { completedAt?: string | null; steps?: Record<string, StepState> } | true | null | undefined;
export type ProgressMap = Record<string, LessonEntry>;
export type VisibleByCourse = Record<string, string[]> | null | undefined;

export interface CourseRef {
    id: string;
    title: string;
    lessonIds: string[];
    /** An organisation's own published course rather than a built-in one. */
    own?: boolean;
}

export interface AssignmentMember {
    id: string;
    displayName: string;
    email: string | null;
    groups: string[];
}

export type CourseStatus = 'not_started' | 'in_progress' | 'done' | 'overdue' | 'unavailable';

export interface CourseProgress {
    courseId: string;
    status: CourseStatus;
    completedAt: string | null;
    score: number | null;
    lessonsDone: number;
    lessonsTotal: number;
}

const completion = nodeRequire('./completion') as {
    lessonDone: (progress: ProgressMap, lessonId: string) => boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when the due date (a whole day, UTC) is over at `now`. */
export function isPastDue(dueDate: string | null | undefined, now: number): boolean {
    if (!dueDate) return false;
    const end = Date.parse(`${dueDate}T00:00:00Z`);
    return Number.isFinite(end) && now >= end + DAY_MS;
}

function entryOf(progress: ProgressMap, lessonId: string) {
    const e = progress?.[lessonId];
    return e && typeof e === 'object' ? e : null;
}

/** First-try-right share of the answered quiz questions in these lessons, 0-100, or null when none was answered. */
export function quizScore(progress: ProgressMap, lessonIds: readonly string[]): number | null {
    let answered = 0;
    let firstTry = 0;
    for (const lessonId of lessonIds) {
        for (const step of Object.values(entryOf(progress, lessonId)?.steps || {})) {
            if (!step || typeof step !== 'object') continue;
            const quiz = Array.isArray(step.choiceIds) || Array.isArray(step.wrongChoiceIds);
            if (!quiz || (step.status !== 'passed' && step.status !== 'failed')) continue;
            answered += 1;
            if (step.status === 'passed' && (step.attempts == null || step.attempts <= 1)) firstTry += 1;
        }
    }
    return answered ? Math.round((firstTry / answered) * 100) : null;
}

function completedAtOf(progress: ProgressMap, lessonId: string): string | null {
    const at = entryOf(progress, lessonId)?.completedAt;
    return typeof at === 'string' && at ? at : null;
}

/**
 * When these lessons of a course were finished, counting a lesson only from the day it joined the course
 * (lessonAdditions.mts): a lesson added later does not undo a completion reached before it, and does not move its
 * date. Null when the course is not finished. `at` is null when the finished lessons carry no date (legacy entries).
 *
 * Starts from the lessons the course always had, takes the moment the last of them was finished, then also requires
 * every lesson that had joined by that day; repeats until no further lesson joins. A required lesson that is not
 * finished means it was never complete: later moments only require more.
 */
export function courseCompletion(
    required: readonly string[],
    progress: ProgressMap,
    addedOn: Readonly<Record<string, string>> = LESSON_ADDED_ON,
): { at: string | null } | null {
    if (!required.length) return null;
    let counted = required.filter((id) => !addedOn[id]);
    if (!counted.length) counted = [...required];
    for (;;) {
        if (!counted.every((id) => completion.lessonDone(progress, id))) return null;
        let at: string | null = null;
        for (const id of counted) {
            const t = completedAtOf(progress, id);
            if (t && (!at || t > at)) at = t;
        }
        const day = at ? at.slice(0, 10) : null;
        const joined = required.filter((id) => !counted.includes(id) && (day === null || (addedOn[id] || '') <= day));
        if (!joined.length) return { at };
        counted = [...counted, ...joined];
    }
}

/** Where one person stands on one course, against the lessons they can open. */
export function courseProgress(course: CourseRef, progress: ProgressMap, visible: VisibleByCourse, dueDate: string | null, now: number): CourseProgress {
    const required = (visible && visible[course.id]) || course.lessonIds || [];
    const p = progress && typeof progress === 'object' ? progress : {};
    const lessonsDone = required.filter((id) => completion.lessonDone(p, id)).length;
    const base = { courseId: course.id, lessonsDone, lessonsTotal: required.length, score: quizScore(p, required) };
    if (!required.length) return { ...base, status: 'unavailable', completedAt: null };
    const finished = courseCompletion(required, p, course.own ? {} : LESSON_ADDED_ON);
    if (finished) return { ...base, status: 'done', completedAt: finished.at };
    const started = lessonsDone > 0 || required.some((id) => Object.keys(entryOf(p, id)?.steps || {}).length > 0);
    if (isPastDue(dueDate, now)) return { ...base, status: 'overdue', completedAt: null };
    return { ...base, status: started ? 'in_progress' : 'not_started', completedAt: null };
}

/** The courses an assignment asks for: the course itself, or every course of the path. Unknown ids are left out. */
export function assignmentCourses(a: Pick<LearningAssignment, 'targetType' | 'targetId'>, courses: readonly CourseRef[]): CourseRef[] {
    const byId = new Map(courses.map((c) => [c.id, c]));
    const ids = a.targetType === 'path' ? [...(getLearningPath(a.targetId)?.courseIds || [])] : [a.targetId];
    return ids.map((id) => byId.get(id)).filter((c): c is CourseRef => !!c);
}

/** Whether an assignment reaches this member: everyone in the organisation, or the members of its group. */
export function appliesTo(a: Pick<LearningAssignment, 'audienceType' | 'groupId'>, member: Pick<AssignmentMember, 'groups'>): boolean {
    if (a.audienceType === 'everyone') return true;
    return !!a.groupId && (member.groups || []).includes(a.groupId);
}

/** One status for a whole assignment: unavailable courses do not count; done when every other course is done. */
export function overallStatus(items: readonly CourseProgress[]): CourseStatus {
    const counted = items.filter((i) => i.status !== 'unavailable');
    if (!counted.length) return 'unavailable';
    if (counted.every((i) => i.status === 'done')) return 'done';
    if (counted.some((i) => i.status === 'overdue')) return 'overdue';
    if (counted.some((i) => i.status === 'done' || i.status === 'in_progress')) return 'in_progress';
    return 'not_started';
}

export interface AssignedCourse extends CourseProgress {
    assignmentId: string;
    dueDate: string | null;
}

export interface AssignmentSummary {
    id: string;
    targetType: LearningAssignment['targetType'];
    targetId: string;
    targetTitle: string;
    audienceType: LearningAssignment['audienceType'];
    groupId: string | null;
    groupName: string | null;
    dueDate: string | null;
    remind: boolean;
    createdAt: string;
    courseIds: string[];
    assignees: number;
    counts: Record<CourseStatus, number>;
}

export interface TeamInputs {
    assignments: readonly LearningAssignment[];
    members: readonly AssignmentMember[];
    courses: readonly CourseRef[];
    groupNames: Record<string, string>;
    progressByUser: Record<string, ProgressMap | undefined>;
    visibleByUser: Record<string, VisibleByCourse>;
    now: number;
}

export function targetTitle(a: Pick<LearningAssignment, 'targetType' | 'targetId'>, courses: readonly CourseRef[]): string {
    if (a.targetType === 'path') return getLearningPath(a.targetId)?.labelFallback || a.targetId;
    return courses.find((c) => c.id === a.targetId)?.title || a.targetId;
}

/**
 * The catalogue key of a built-in course's title, the one the client translates it with
 * (`learn.course.<id without "course-">.title`); null for an organisation's own course, whose title is its author's.
 */
export function courseTitleKey(course: Pick<CourseRef, 'id' | 'own'>): string | null {
    if (course.own || !course.id.startsWith('course-')) return null;
    return `learn.course.${course.id.slice('course-'.length)}.title`;
}

/** The catalogue key of what an assignment names (a path's label, a built-in course's title), or null. */
export function targetTitleKey(a: Pick<LearningAssignment, 'targetType' | 'targetId'>, courses: readonly CourseRef[]): string | null {
    if (a.targetType === 'path') return getLearningPath(a.targetId)?.labelKey || null;
    const course = courses.find((c) => c.id === a.targetId);
    return course ? courseTitleKey(course) : null;
}

const emptyCounts =(): Record<CourseStatus, number> => ({ not_started: 0, in_progress: 0, done: 0, overdue: 0, unavailable: 0 });

/**
 * The admin view: each assignment with how many people stand where (one count per person, their overall status
 * on it), and per member the assigned courses with their status.
 */
export function teamAssignmentProgress(input: TeamInputs): { assignments: AssignmentSummary[]; byMember: Record<string, AssignedCourse[]> } {
    const byMember: Record<string, AssignedCourse[]> = {};
    const assignments = input.assignments.map((a): AssignmentSummary => {
        const courses = assignmentCourses(a, input.courses);
        const counts = emptyCounts();
        let assignees = 0;
        for (const m of input.members) {
            if (!appliesTo(a, m)) continue;
            assignees += 1;
            const items = courses.map((c) => courseProgress(c, input.progressByUser[m.id] || {}, input.visibleByUser[m.id], a.dueDate, input.now));
            counts[overallStatus(items)] += 1;
            const list = byMember[m.id] || (byMember[m.id] = []);
            for (const item of items) list.push({ ...item, assignmentId: a.id, dueDate: a.dueDate });
        }
        return {
            id: a.id,
            targetType: a.targetType,
            targetId: a.targetId,
            targetTitle: targetTitle(a, input.courses),
            audienceType: a.audienceType,
            groupId: a.groupId,
            groupName: a.groupId ? (input.groupNames[a.groupId] || null) : null,
            dueDate: a.dueDate,
            remind: a.remind,
            createdAt: a.createdAt,
            courseIds: courses.map((c) => c.id),
            assignees,
            counts,
        };
    });
    return { assignments, byMember };
}

export interface MyAssignment {
    id: string;
    targetType: LearningAssignment['targetType'];
    targetId: string;
    title: string;
    dueDate: string | null;
    assignedAt: string;
    status: CourseStatus;
    courses: Array<{ courseId: string; title: string; status: CourseStatus; completedAt: string | null; lessonsDone: number; lessonsTotal: number }>;
}

/** The learner's own list ("Assigned to you"): open ones first (overdue, then by due date), done ones last. */
export function myAssignments({ member, assignments, courses, progress, visible, now }: {
    member: Pick<AssignmentMember, 'groups'>;
    assignments: readonly LearningAssignment[];
    courses: readonly CourseRef[];
    progress: ProgressMap;
    visible: VisibleByCourse;
    now: number;
}): MyAssignment[] {
    const rank: Record<CourseStatus, number> = { overdue: 0, in_progress: 1, not_started: 1, done: 2, unavailable: 3 };
    return assignments
        .filter((a) => appliesTo(a, member))
        .map((a): MyAssignment => {
            const list = assignmentCourses(a, courses);
            const items = list.map((c) => courseProgress(c, progress, visible, a.dueDate, now));
            return {
                id: a.id,
                targetType: a.targetType,
                targetId: a.targetId,
                title: targetTitle(a, courses),
                dueDate: a.dueDate,
                assignedAt: a.createdAt,
                status: overallStatus(items),
                courses: items.map((i, n) => ({
                    courseId: i.courseId, title: list[n].title, status: i.status, completedAt: i.completedAt,
                    lessonsDone: i.lessonsDone, lessonsTotal: i.lessonsTotal,
                })),
            };
        })
        .sort((x, y) => rank[x.status] - rank[y.status]
            || (x.dueDate || '9999-12-31').localeCompare(y.dueDate || '9999-12-31')
            || x.assignedAt.localeCompare(y.assignedAt));
}
