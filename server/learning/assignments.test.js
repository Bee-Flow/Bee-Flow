// @typecheck
/**
 * Who an assignment reaches and where each person stands (learning/assignments.mts).
 *
 * Run: cd server && node --test learning/assignments.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const {
    isPastDue, quizScore, courseProgress, assignmentCourses, appliesTo, overallStatus,
    teamAssignmentProgress, myAssignments, courseTitleKey, targetTitleKey, courseCompletion,
} = require('./assignments.mts');

const NOW = Date.parse('2026-12-10T12:00:00Z');
const COURSE_A = { id: 'course-a', title: 'Course A', lessonIds: ['a1', 'a2'] };
const COURSE_B = { id: 'course-b', title: 'Course B', lessonIds: ['b1'] };
const FOUNDATIONS = { id: 'course-foundations', title: 'Foundations', lessonIds: ['getting-started'] };
const COURSES = [COURSE_A, COURSE_B, FOUNDATIONS];

/** @param {Partial<import('../stores/learningAssignmentStore.mts').LearningAssignment>} over */
const assignment = (over) => /** @type {import('../stores/learningAssignmentStore.mts').LearningAssignment} */ ({
    id: 'as1', orgId: 'org1', targetType: 'course', targetId: 'course-a', audienceType: 'everyone',
    groupId: null, dueDate: null, remind: true, createdBy: 'admin', createdAt: '2026-12-01T00:00:00.000Z', ...over,
});

test('the due date counts as a whole day in UTC', () => {
    assert.strictEqual(isPastDue('2026-12-10', NOW), false, 'on the day itself it is not yet past');
    assert.strictEqual(isPastDue('2026-12-09', NOW), true);
    assert.strictEqual(isPastDue(null, NOW), false);
});

test('quiz score: first-try-right share of the answered quiz steps; null without any', () => {
    const progress = {
        a1: { steps: { q1: { status: 'passed', attempts: 1, choiceIds: ['a'] }, q2: { status: 'passed', attempts: 3, choiceIds: ['b'] } } },
        a2: { steps: { q3: { status: 'failed', attempts: 1, wrongChoiceIds: ['c'] }, v1: { status: 'watched' }, ex: { status: 'passed', score: 90 } } },
    };
    assert.strictEqual(quizScore(progress, ['a1', 'a2']), 33);
    assert.strictEqual(quizScore(progress, ['b1']), null);
});

test('course progress: not started, in progress, done with its date, overdue, unavailable', () => {
    assert.strictEqual(courseProgress(COURSE_A, {}, null, null, NOW).status, 'not_started');
    assert.strictEqual(courseProgress(COURSE_A, { a1: { completedAt: '2026-12-02T10:00:00Z' } }, null, null, NOW).status, 'in_progress');
    assert.strictEqual(courseProgress(COURSE_A, { a1: { steps: { s: { status: 'passed' } } } }, null, null, NOW).status, 'in_progress');
    const done = courseProgress(COURSE_A, { a1: { completedAt: '2026-12-02T10:00:00Z' }, a2: { completedAt: '2026-12-03T10:00:00Z' } }, null, '2026-11-01', NOW);
    assert.strictEqual(done.status, 'done', 'finished counts as done even after the due date');
    assert.strictEqual(done.completedAt, '2026-12-03T10:00:00Z');
    assert.strictEqual(courseProgress(COURSE_A, { a1: { completedAt: '2026-12-02T10:00:00Z' } }, null, '2026-12-01', NOW).status, 'overdue');
    assert.strictEqual(courseProgress(COURSE_A, {}, { 'course-a': [] }, '2026-12-01', NOW).status, 'unavailable', 'a course they cannot open is never overdue');
    const visibleOnlyA1 = courseProgress(COURSE_A, { a1: { completedAt: '2026-12-02T10:00:00Z' } }, { 'course-a': ['a1'] }, null, NOW);
    assert.strictEqual(visibleOnlyA1.status, 'done', 'only the lessons the person can open count');
    assert.strictEqual(visibleOnlyA1.lessonsTotal, 1);
});

test('a lesson added to a course later does not undo or move a completion reached before it', () => {
    const added = { a2: '2026-12-05' };
    const before = { a1: { completedAt: '2026-11-20T10:00:00Z' } };
    assert.deepStrictEqual(courseCompletion(['a1', 'a2'], before, added), { at: '2026-11-20T10:00:00Z' }, 'finished before a2 joined the course');
    assert.deepStrictEqual(courseCompletion(['a1', 'a2'], { ...before, a2: { completedAt: '2026-12-08T10:00:00Z' } }, added), { at: '2026-11-20T10:00:00Z' },
        'doing the new lesson later keeps the first completion date');
    const after = { a1: { completedAt: '2026-12-06T10:00:00Z' } };
    assert.strictEqual(courseCompletion(['a1', 'a2'], after, added), null, 'after a2 joined, a2 is required');
    assert.deepStrictEqual(courseCompletion(['a1', 'a2'], { ...after, a2: { completedAt: '2026-12-07T10:00:00Z' } }, added), { at: '2026-12-07T10:00:00Z' });
    assert.deepStrictEqual(courseCompletion(['a2'], { a2: { completedAt: '2026-12-07T10:00:00Z' } }, added), { at: '2026-12-07T10:00:00Z' }, 'a course of added lessons only counts them all');

    // Through courseProgress with the real list: chat-incognito joined its course on 2026-12-10.
    const course = { id: 'course-x', title: 'X', lessonIds: ['getting-started', 'chat-incognito'] };
    const kept = courseProgress(course, { 'getting-started': { completedAt: '2026-11-20T10:00:00Z' } }, null, null, NOW);
    assert.strictEqual(kept.status, 'done');
    assert.strictEqual(kept.completedAt, '2026-11-20T10:00:00Z');
    assert.strictEqual(kept.lessonsDone, 1, 'the lesson counts still show the current course');
    const own = courseProgress({ ...course, own: true }, { 'getting-started': { completedAt: '2026-11-20T10:00:00Z' } }, null, null, NOW);
    assert.strictEqual(own.status, 'in_progress', 'an organisation\'s own course counts every lesson');
});

test('a path assignment means every course of the path that exists', () => {
    const ids = assignmentCourses({ targetType: 'path', targetId: 'everyday' }, COURSES).map((c) => c.id);
    assert.deepStrictEqual(ids, ['course-foundations']);
    assert.deepStrictEqual(assignmentCourses({ targetType: 'course', targetId: 'course-b' }, COURSES).map((c) => c.id), ['course-b']);
    assert.deepStrictEqual(assignmentCourses({ targetType: 'course', targetId: 'gone' }, COURSES), []);
});

test('an assignment reaches everyone, or the members of its group only', () => {
    assert.strictEqual(appliesTo({ audienceType: 'everyone', groupId: null }, { groups: [] }), true);
    assert.strictEqual(appliesTo({ audienceType: 'group', groupId: 'g1' }, { groups: ['g1'] }), true);
    assert.strictEqual(appliesTo({ audienceType: 'group', groupId: 'g1' }, { groups: ['g2'] }), false);
    assert.strictEqual(appliesTo({ audienceType: 'group', groupId: null }, { groups: ['g1'] }), false);
});

test('overall status leaves unavailable courses out', () => {
    const item = (status) => ({ courseId: 'x', status, completedAt: null, score: null, lessonsDone: 0, lessonsTotal: 1 });
    assert.strictEqual(overallStatus([item('done'), item('unavailable')]), 'done');
    assert.strictEqual(overallStatus([item('done'), item('not_started')]), 'in_progress');
    assert.strictEqual(overallStatus([item('overdue'), item('in_progress')]), 'overdue');
    assert.strictEqual(overallStatus([item('unavailable')]), 'unavailable');
    assert.strictEqual(overallStatus([item('not_started')]), 'not_started');
});

test('team view: counts per assignment and the assigned courses per member', () => {
    const members = [
        { id: 'u1', displayName: 'Ann', email: null, groups: ['g1'] },
        { id: 'u2', displayName: 'Ben', email: null, groups: [] },
    ];
    const { assignments, byMember } = teamAssignmentProgress({
        assignments: [assignment({ id: 'as1' }), assignment({ id: 'as2', targetId: 'course-b', audienceType: 'group', groupId: 'g1', dueDate: '2026-12-01' })],
        members,
        courses: COURSES,
        groupNames: { g1: 'Sales' },
        progressByUser: { u1: { a1: { completedAt: '2026-12-02T00:00:00Z' }, a2: { completedAt: '2026-12-03T00:00:00Z' } } },
        visibleByUser: {},
        now: NOW,
    });
    assert.strictEqual(assignments[0].assignees, 2);
    assert.deepStrictEqual(assignments[0].counts, { not_started: 1, in_progress: 0, done: 1, overdue: 0, unavailable: 0 });
    assert.strictEqual(assignments[1].assignees, 1);
    assert.strictEqual(assignments[1].groupName, 'Sales');
    assert.strictEqual(assignments[1].counts.overdue, 1);
    assert.deepStrictEqual(byMember.u1.map((i) => [i.assignmentId, i.courseId, i.status]), [['as1', 'course-a', 'done'], ['as2', 'course-b', 'overdue']]);
    assert.deepStrictEqual(byMember.u2.map((i) => i.status), ['not_started']);
});

test('the learner\'s own list: only what reaches them, overdue first, done last', () => {
    const list = myAssignments({
        member: { groups: [] },
        assignments: [
            assignment({ id: 'done', targetId: 'course-b' }),
            assignment({ id: 'late', dueDate: '2026-12-01' }),
            assignment({ id: 'other-group', audienceType: 'group', groupId: 'g9' }),
        ],
        courses: COURSES,
        progress: { b1: { completedAt: '2026-12-05T00:00:00Z' } },
        visible: null,
        now: NOW,
    });
    assert.deepStrictEqual(list.map((a) => [a.id, a.status]), [['late', 'overdue'], ['done', 'done']]);
    assert.strictEqual(list[0].title, 'Course A');
    assert.deepStrictEqual(list[1].courses[0], { courseId: 'course-b', title: 'Course B', status: 'done', completedAt: '2026-12-05T00:00:00Z', lessonsDone: 1, lessonsTotal: 1 });
});

test('every built-in course and path has the catalogue title key the reminders and the record translate it with', () => {
    const en = require('../i18n/defaults/en/learn.js');
    for (const c of require('./courseCatalog').COURSES) {
        const key = courseTitleKey(c);
        assert.ok(key && en[key], `${c.id}: ${key} is not in the catalogue`);
    }
    for (const p of require('./learningPaths.mts').LEARNING_PATHS) {
        const key = targetTitleKey({ targetType: 'path', targetId: p.id }, []);
        assert.ok(key && en[key], `${p.id}: ${key} is not in the catalogue`);
    }
    assert.strictEqual(courseTitleKey({ id: 'orgc-abc123', own: true }), null, 'an organisation\'s own course keeps its stored title');
});
