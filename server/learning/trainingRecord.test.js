// @typecheck
/**
 * The training record (learning/trainingRecord.mts): which rows it holds for a period, the CSV, and the HTML the
 * PDF is printed from (escaped, with the heading and the note that it is evidence, not a verdict).
 *
 * Run: cd server && node --test learning/trainingRecord.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { trainingRecordRows, recordCsv, recordHtml, englishWords, recordWords } = require('./trainingRecord.mts');

const NOW = Date.parse('2026-12-10T12:00:00Z');
const COURSES = [
    { id: 'course-a', title: 'Course A', lessonIds: ['a1'] },
    { id: 'course-b', title: 'Course B', lessonIds: ['b1'] },
    { id: 'course-c', title: 'Course C', lessonIds: ['c1'] },
];
const MEMBERS = [
    { id: 'u2', displayName: 'Zoe', email: 'zoe@example.test', groups: ['g1'], orgRole: 'member' },
    { id: 'u1', displayName: 'Ann <script>', email: 'ann@example.test', groups: [], orgRole: 'org_admin' },
];
const ASSIGNMENTS = [{
    id: 'as1', orgId: 'org1', targetType: 'course', targetId: 'course-c', audienceType: 'group', groupId: 'g1',
    dueDate: '2026-12-01', remind: true, createdBy: null, createdAt: '2026-11-01T00:00:00.000Z',
}];

/** @param {{ from?: string | null, to?: string | null }} [range] */
function rows({ from = null, to = null } = {}) {
    return trainingRecordRows({
        members: MEMBERS,
        courses: COURSES,
        assignments: /** @type {any} */ (ASSIGNMENTS),
        groupNames: { g1: 'Sales' },
        progressByUser: {
            u1: { a1: { completedAt: '2026-06-01T09:00:00Z' }, b1: { completedAt: '2026-11-20T09:00:00Z', steps: { q: { status: 'passed', attempts: 1, choiceIds: ['x'] } } } },
            u2: { a1: { completedAt: '2026-11-02T09:00:00Z' } },
        },
        visibleByUser: {},
        certsByUser: { u1: { 'cert-x': { certificateId: 'cert-x', courses: [{ courseId: 'course-b' }] } } },
        from, to, now: NOW,
    });
}

test('completions in the period plus open assigned courses, people sorted by name', () => {
    const all = rows();
    assert.deepStrictEqual(all.map((r) => [r.name, r.courseId, r.status]), [
        ['Ann <script>', 'course-a', 'done'],
        ['Ann <script>', 'course-b', 'done'],
        ['Zoe', 'course-a', 'done'],
        ['Zoe', 'course-c', 'overdue'],
    ]);
    const b = all[1];
    assert.strictEqual(b.completedOn, '2026-11-20');
    assert.strictEqual(b.score, 100);
    assert.strictEqual(b.certificate, 'cert-x', 'the catalogue id, never a serial');
    assert.strictEqual(b.role, 'org_admin');
    assert.strictEqual(all[3].groups, 'Sales');
    assert.strictEqual(all[3].dueDate, '2026-12-01');
    assert.strictEqual(all[3].completedOn, null);
});

test('the period filters completions on their date; open assigned courses stay listed', () => {
    const nov = rows({ from: '2026-11-01', to: '2026-11-30' });
    assert.deepStrictEqual(nov.map((r) => [r.name, r.courseId]), [['Ann <script>', 'course-b'], ['Zoe', 'course-a'], ['Zoe', 'course-c']]);
});

test('CSV: translated headings, a row per line, status in words', () => {
    const csv = recordCsv(rows(), englishWords());
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    assert.strictEqual(lines[0], 'Name,Email,Role,Groups,Course,Status,Completed on,Quiz score (%),Certificate id,Due date');
    assert.strictEqual(lines.length, 5);
    assert.match(lines[4], /^Zoe,zoe@example\.test,member,Sales,Course C,Overdue,,,,2026-12-01$/);
});

test('HTML: escaped values, the heading, the note, and an empty-state row', async () => {
    const words = await recordWords('en', { orgName: 'Acme & Co', from: '2026-01-01', to: null, now: NOW }, async (_l, key, vars) => `${key}${vars ? JSON.stringify(vars) : ''}`);
    assert.strictEqual(words.title, 'learn_admin.record.title');
    assert.match(words.period, /"to":"…"/);
    const html = recordHtml(rows(), { ...englishWords(), disclaimer: 'Evidence, not a verdict.', organisation: 'Acme & Co' });
    assert.ok(html.includes('Training record (AI literacy, EU AI Act art. 4)'));
    assert.ok(html.includes('Evidence, not a verdict.'));
    assert.ok(html.includes('Ann &lt;script&gt;'));
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('Acme &amp; Co'));
    assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from outside');
    assert.ok(recordHtml([], englishWords()).includes('No training in this period.'));
});

test('a built-in course title is in the record\'s language; an organisation\'s own course keeps its title', async () => {
    /** @type {(locale: string, key: string) => Promise<string>} */
    const translate = async (locale, key) => (locale === 'nl' && key === 'learn.course.foundations.title' ? 'Bee Flow basis' : key);
    const words = await recordWords('nl', { orgName: 'Org', from: null, to: null, now: NOW }, translate);
    assert.strictEqual(words.courses['course-foundations'], 'Bee Flow basis');
    assert.strictEqual(words.courses['course-prompting'], 'Prompt Engineering', 'English when the locale has no title');
    const base = { userId: 'u1', name: 'Ann', email: null, role: '', groups: '', status: /** @type {const} */ ('done'), completedOn: '2026-11-02', score: null, certificate: '', dueDate: null };
    const csv = recordCsv([
        { ...base, courseId: 'course-foundations', course: 'Bee Flow Foundations' },
        { ...base, courseId: 'orgc-abc123', course: 'Our own course' },
    ], { ...englishWords(), courses: words.courses });
    assert.match(csv, /,Bee Flow basis,/);
    assert.match(csv, /,Our own course,/);
});

test('a course finished before a lesson was added to it stays in the record of its period', () => {
    const foundations = require('./courseCatalog').COURSES.find((/** @type {{ id: string }} */ c) => c.id === 'course-foundations');
    const { LESSON_ADDED_ON } = require('./lessonAdditions.mts');
    const progress = Object.fromEntries(foundations.lessonIds.filter((/** @type {string} */ id) => !LESSON_ADDED_ON[id]).map((/** @type {string} */ id) => [id, { completedAt: '2026-11-15T09:00:00Z' }]));
    const record = trainingRecordRows({
        members: [MEMBERS[0]], courses: [{ id: foundations.id, title: foundations.title, lessonIds: [...foundations.lessonIds] }],
        assignments: [], groupNames: {}, progressByUser: { u2: progress }, visibleByUser: {}, certsByUser: {},
        from: '2026-11-01', to: '2026-11-30', now: NOW,
    });
    assert.deepStrictEqual(record.map((r) => [r.courseId, r.status, r.completedOn]), [['course-foundations', 'done', '2026-11-15']]);
});

test('the English words never claim compliance', () => {
    const en = require('../i18n/defaults/en/learn_admin.js');
    for (const [key, text] of Object.entries(en)) {
        assert.ok(!/\b(is|are|makes?\s+\w+)\s+compliant\b/i.test(String(text)), `${key} claims compliance`);
    }
    assert.match(en['learn_admin.record.title'], /AI literacy, EU AI Act art\. 4/);
});
