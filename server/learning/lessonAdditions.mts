/**
 * Lessons added to a built-in course after the course shipped, with the day they were added (YYYY-MM-DD, UTC).
 *
 * Course completion in the assignments, the reminders and the training record (learning/assignments.mts
 * `courseCompletion`) counts a lesson only from the day it joined its course: someone who finished a course
 * before a lesson was added to it keeps that completion and its date. Without this list a new lesson would turn
 * every past completion back into "in progress" and drop it from a training record of the period it happened in.
 *
 * When a lesson joins an existing course, add it here with the day it ships. lessonAdditions.test.js fails when
 * a course holds a lesson that is neither in its baseline nor in this list.
 */

export const LESSON_ADDED_ON: Readonly<Record<string, string>> = Object.freeze({
    'chat-cards-and-forms': '2026-12-10',
    'chat-incognito': '2026-12-10',
    'connected-folders': '2026-12-10',
    'mobile-app': '2026-12-10',
    'desktop-app': '2026-12-10',
    'chat-web-search-sources': '2026-12-10',
    'apps-mailbox-import': '2026-12-10',
    'support-inbox': '2026-12-10',
});
