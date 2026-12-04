// URL shape for the projects views, in one place — same split as
// components/admin/Studio/studioRoutes.js, so the parse and the build can't
// drift apart (they did: the create route had no path at all).
//
// Five destinations:
//   /app/projects                  the list
//   /app/tasks[/:view[/:taskId]]   my tasks across my projects, as a list, a
//                                  board or planning, with one task open (its
//                                  own place in the sidebar; the old
//                                  /app/projects/my-tasks forwards here)
//   /app/projects/new              the create form   (AgentHub's `''` sentinel)
//   /app/projects/:id[/:tab]       one project, on one of its sections
//   /app/projects/:id/:tab/:sub    one item inside a section (a team chat, a
//                                  document, a meeting), so "open this chat" is
//                                  a link rather than a set of instructions
//
// Project ids are UUIDs server-side, so the literals `new` and `my-tasks` can
// never collide with a real id.

/** The tab of the projects list that shows my tasks; its `sub` is `view` or `view/taskId`. */
export const MY_TASKS_TAB = 'my-tasks';

/** The address of Tasks, the place with my tasks in it. */
const MY_TASKS_PATH = '/app/tasks';

/** Whether an address is Tasks (or a view or task inside it). */
export function isMyTasksPath(pathname: string | null | undefined): boolean {
    return pathname === MY_TASKS_PATH || String(pathname ?? '').startsWith(`${MY_TASKS_PATH}/`);
}

/** Where a projects URL points: a project (`''` is the create form), a section, an item. */
export interface ProjectUrl {
    projectId: string | null;
    tab: string | null;
    sub: string | null;
}

/**
 * @returns null when the path isn't a projects path at all, so callers can tell
 *   "no project" apart from "the project list". `''` means the create form.
 */
export function parseProjectUrl(pathname: string): ProjectUrl | null {
    const tasks = pathname.match(/^\/app\/tasks(?:\/([a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)?))?\/?$/);
    if (tasks) return { projectId: null, tab: MY_TASKS_TAB, sub: tasks[1] || null };
    if (!/^\/app\/projects(\/|$)/.test(pathname)) return null;
    const mine = pathname.match(/^\/app\/projects\/my-tasks(?:\/([a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)?))?\/?$/);
    if (mine) return { projectId: null, tab: MY_TASKS_TAB, sub: mine[1] || null };
    const m = pathname.match(/^\/app\/projects\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9_-]+))?(?:\/([a-zA-Z0-9_-]+))?/);
    if (!m) return { projectId: null, tab: null, sub: null };
    if (m[1] === 'new') return { projectId: '', tab: null, sub: null };
    return { projectId: m[1], tab: m[2] || null, sub: (m[2] && m[3]) || null };
}

/** Inverse of parseProjectUrl. `''` → the create form, null/undefined → the list (or my tasks on it). */
export function projectRoutePath(projectId?: string | null, tab?: string | null, sub?: string | null): string {
    if (projectId === '') return '/app/projects/new';
    if (!projectId) return tab === MY_TASKS_TAB ? `${MY_TASKS_PATH}${sub ? `/${sub}` : ''}` : '/app/projects';
    if (!tab) return `/app/projects/${projectId}`;
    return `/app/projects/${projectId}/${tab}${sub ? `/${sub}` : ''}`;
}
