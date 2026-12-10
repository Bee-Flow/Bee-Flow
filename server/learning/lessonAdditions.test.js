// @typecheck
/**
 * Every lesson that joined a built-in course after it shipped is listed with its day (learning/lessonAdditions.mts),
 * so a past completion of that course stays a completion.
 *
 * Run: cd server && node --test learning/lessonAdditions.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { COURSES } = require('./courseCatalog');
const { LESSON_ADDED_ON } = require('./lessonAdditions.mts');

// The number of lessons each built-in course held before the additions in LESSON_ADDED_ON. A lesson added to a
// course raises its count: list that lesson in LESSON_ADDED_ON with the day it ships. A new course joins here
// with its first lesson count.
const BASELINE_LESSON_COUNT = {
    'course-foundations': 8,
    'course-prompting': 5,
    'course-privacy-everyday': 3,
    'course-power': 6,
    'course-cowork': 4,
    'course-research': 5,
    'course-meeting-notes': 4,
    'course-build-agent': 7,
    'course-agent-knowledge': 4,
    'course-skills-automation': 4,
    'course-automations-mastery': 6,
    'course-automations-production': 8,
    'course-data-and-forms': 7,
    'course-apps': 8,
    'course-playbooks-solutions': 4,
    'course-admin-essentials': 5,
    'course-admin-privacy-shield': 4,
    'course-admin-trust': 8,
    'course-admin-operations': 7,
    'course-hive-master': 1,
};

test('every lesson a built-in course gained after it shipped is listed with the day it was added', () => {
    for (const course of COURSES) {
        const baseline = /** @type {Record<string, number>} */ (BASELINE_LESSON_COUNT)[course.id];
        assert.ok(baseline !== undefined, `${course.id} is new: add it to BASELINE_LESSON_COUNT with its lesson count`);
        const original = (course.lessonIds || []).filter((id) => !LESSON_ADDED_ON[id]);
        assert.strictEqual(original.length, baseline,
            `${course.id} holds ${original.length} lessons not in LESSON_ADDED_ON, expected ${baseline}: list a lesson added to it in learning/lessonAdditions.mts`);
    }
});

test('every listed lesson exists in a course and carries a YYYY-MM-DD day', () => {
    const inCourse = new Set(COURSES.flatMap((c) => c.lessonIds || []));
    for (const [id, day] of Object.entries(LESSON_ADDED_ON)) {
        assert.ok(inCourse.has(id), `${id} is in no course`);
        assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
    }
});
