/**
 * What the AI may read of a member's work: the open tasks in the projects they
 * are in, and the meeting notes they can open with their action items. Read
 * only, and only what the member could see on the screen themselves:
 *
 *   tasks     a project is read only when the member holds a role on it (the
 *             gate of GET /api/projects/:id/tasks), it is no Studio Solution,
 *             it is not archived, and the member belongs to its organisation
 *   meetings  a note is read through the transcription store's own read rule
 *             (owner, shared with them, published to their organisation and
 *             groups, or filed in a project they are a member of), never with
 *             the platform administrator's bypass
 *
 * What comes back is built field by field from an allow-list (a title, the
 * project's name, status, dates, people's display names), never a row with
 * keys taken out: a column added later does not ride along. An action item
 * that became a task shows the task's state, since the task is where that
 * state lives (the meeting page does the same).
 *
 * A person's own chat that belongs to a project also reads the meeting notes
 * filed in THAT project: their names for the prompt, and one note's content
 * (summary, decisions, open questions, action items, transcript) on request.
 * The project is the one the chat validated, the member must still be able to
 * read it (the tasks gates above), the store's read rule decides per note, and
 * a note filed elsewhere is refused even when the member could open it.
 *
 * Offered as tools to a person's own chat (projects/workTools.mts) and to a
 * project's team chat (projects/chatItemTools.mts).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type Role = 'owner' | 'editor' | 'viewer' | null;
export type WorkProject = { id: string, name?: string | null, kind?: string | null, archivedAt?: string | null, organizationId?: string | null, ownerId?: string };
type TaskRow = { id: string, title: string, status: string, assigneeIds?: string[] | null, createdBy?: string | null, dueDate?: string | null };
type Box = { openTitle: (id: string, sealed: string) => string };
type NoteRow = { id: string, title?: string | null, status?: string | null, createdAt?: string | null, projectId?: string | null, actionItems?: unknown,
    summary?: string | null, decisions?: unknown, questions?: unknown, transcript?: string | null };
type NoteCard = { id: string, title?: string | null, status?: string | null, createdAt?: string | null };
type Access = { orgIds: string[], userGroupIds: string[] };

/** Every dependency is a seam; the defaults are the real modules, required when first used. */
export type WorkDeps = {
    listUserProjects?: (userId: string, groupIds: string[]) => Promise<WorkProject[]>,
    userGroups?: (userId: string) => Promise<string[]>,
    getProjectRole?: (userId: string, projectId: string) => Promise<Role>,
    projectOrg?: { projectOrgOf: (p: WorkProject) => Promise<string>, belongsToProjectOrg: (userId: string, org: string) => Promise<boolean> },
    listBoard?: (projectId: string) => Promise<{ tasks: TaskRow[] }>,
    tasksFromMeeting?: (projectId: string, meetingId: string) => Promise<Map<string, string>>,
    boxFor?: (project: WorkProject) => Promise<Box>,
    nameOf?: (userId: string) => Promise<string>,
    listNotes?: (userId: string, access: Access) => Promise<NoteCard[]>,
    listProjectMeetings?: (projectId: string, limit?: number) => Promise<NoteCard[]>,
    readNote?: (id: string, userId: string, access: Access) => Promise<NoteRow | null>,
    orgIdsOf?: (req: unknown) => Promise<string[]>,
};

export const TASKS_MAX = 60;
export const MEETINGS_MAX = 10;
const ACTION_ITEMS_MAX = 25;
const TEXT_MAX = 300;
const QUERY_MAX = 100;

const STATUS_WORD: Record<string, string> = { todo: 'to do', doing: 'in progress', done: 'done' };

function resolve(deps: WorkDeps): Required<WorkDeps> {
    const req = (p: string) => nodeRequire(p);
    return {
        listUserProjects: deps.listUserProjects || ((userId, groupIds) => req('../stores/projectStore').listUserProjects(userId, groupIds)),
        userGroups: deps.userGroups || ((userId) => req('../auth/audience').resolveUserGroups(userId)),
        getProjectRole: deps.getProjectRole || ((userId, projectId) => req('../auth/projectAccess').getProjectRole(userId, projectId)),
        projectOrg: deps.projectOrg || req('./projectOrg'),
        listBoard: deps.listBoard || ((projectId) => req('../stores/projectTaskStore').listBoard(projectId)),
        tasksFromMeeting: deps.tasksFromMeeting || ((projectId, meetingId) => req('../stores/projectTaskStore').tasksFromMeeting(projectId, meetingId)),
        boxFor: deps.boxFor || ((project) => req('./chatCrypto').forProject(project, { what: 'Tasks' })),
        nameOf: deps.nameOf || (async (userId) => {
            const user = await req('../stores/userStore').getUser(userId);
            return user ? String(req('../core/documents/documentPeople').displayNameOf(user) || '') : '';
        }),
        listNotes: deps.listNotes || ((userId, access) => req('../stores/transcriptionStore').getTranscriptions(userId, { limit: 50, ...access, isSuperAdmin: false })),
        listProjectMeetings: deps.listProjectMeetings || ((projectId, limit) => req('../stores/transcriptionStore').listProjectMeetings(projectId, { limit: limit ?? 20 })),
        readNote: deps.readNote || ((id, userId, access) => req('../stores/transcriptionStore').getTranscription(id, userId, { ...access, isSuperAdmin: false })),
        orgIdsOf: deps.orgIdsOf || (async (request) => {
            if (!request) return [];
            // null is the platform administrator's "every organisation": not used here.
            const ids = await req('../auth').resolveUserOrgIds(request);
            return ids ? [...ids].map(String) : [];
        }),
    };
}

const clip = (v: unknown, max = TEXT_MAX): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const dayOf = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const today = (): string => new Date().toISOString().slice(0, 10);

/** The projects whose tasks this member may read: a role, a project that holds tasks, their organisation. */
async function readableProjects(d: Required<WorkDeps>, userId: string, only?: (p: WorkProject) => boolean): Promise<WorkProject[]> {
    const listed = await d.listUserProjects(userId, await d.userGroups(userId));
    const out: WorkProject[] = [];
    for (const project of listed) {
        if (!project?.id || project.kind === 'solution' || project.archivedAt) continue;
        if (only && !only(project)) continue;
        if (await projectReadable(d, userId, project)) out.push(project);
    }
    return out;
}

async function projectReadable(d: Required<WorkDeps>, userId: string, project: WorkProject): Promise<boolean> {
    if (!(await d.getProjectRole(userId, project.id))) return false;
    return d.projectOrg.belongsToProjectOrg(userId, await d.projectOrg.projectOrgOf(project));
}

/** A task is the member's when it is given to them, or they made it and gave it to nobody. */
export function isMine(task: { assigneeIds?: string[] | null, createdBy?: string | null }, userId: string): boolean {
    const assignees = Array.isArray(task.assigneeIds) ? task.assigneeIds : [];
    return assignees.includes(userId) || (assignees.length === 0 && task.createdBy === userId);
}

function names(d: Required<WorkDeps>) {
    const cache = new Map<string, Promise<string>>();
    return (id: string) => {
        if (!cache.has(id)) cache.set(id, d.nameOf(id).catch(() => ''));
        return cache.get(id) as Promise<string>;
    };
}

export type TaskQuery = { userId: string, project?: string, projectId?: string, mineOnly?: boolean, includeDone?: boolean };
/** What the model reads: the tasks, or a sentence that says why there are none. */
export type TaskList = { ok: boolean, error?: string, scope?: string, tasks?: Array<Record<string, unknown>>, more?: number, message?: string };

/** Which projects the question is about: one by id, the ones with the word in their name, or all (undefined). */
function projectFilter(q: TaskQuery, wanted: string): ((p: WorkProject) => boolean) | undefined {
    if (q.projectId) return (p) => p.id === q.projectId;
    if (wanted) return (p) => p.id === q.project || String(p.name || '').toLowerCase().includes(wanted);
    return undefined;
}

type RowContext = { mineOnly: boolean, nameOf: (id: string) => Promise<string>, now: string };

function titleOf(box: Box, task: TaskRow): string {
    try { return clip(box.openTitle(task.id, task.title)); } catch { return ''; }
}

/** One task as the model reads it, by the allow-list. */
async function taskRowOf(task: TaskRow, project: WorkProject, box: Box, how: RowContext): Promise<Record<string, unknown>> {
    const due = dayOf(task.dueDate);
    const assignees = (await Promise.all((task.assigneeIds || []).map(how.nameOf))).filter(Boolean);
    return {
        title: titleOf(box, task) || '(unreadable title)',
        project: clip(project.name, 120),
        status: STATUS_WORD[task.status] || task.status,
        due,
        ...(due && due < how.now && task.status !== 'done' ? { overdue: true } : {}),
        assignees,
    };
}

/** The tasks of one project that the question asks for. */
async function projectRows(d: Required<WorkDeps>, project: WorkProject, q: TaskQuery, how: RowContext): Promise<Array<Record<string, unknown>>> {
    const { tasks } = await d.listBoard(project.id);
    const shown = (tasks || []).filter((t) => (q.includeDone || t.status !== 'done') && (!how.mineOnly || isMine(t, q.userId)));
    if (!shown.length) return [];
    const box = await d.boxFor(project);
    const rows: Array<Record<string, unknown>> = [];
    for (const task of shown) rows.push(await taskRowOf(task, project, box, how));
    return rows;
}

/**
 * Open tasks across the member's projects, or in one project (`projectId`
 * exactly, or `project` as a part of its name). `mineOnly` defaults to true
 * across projects and to false for one project.
 */
export async function listTasks(deps: WorkDeps, q: TaskQuery): Promise<TaskList> {
    const d = resolve(deps);
    const wanted = clip(q.project, QUERY_MAX).toLowerCase();
    const narrowed = Boolean(q.projectId || wanted);
    const projects = await readableProjects(d, q.userId, projectFilter(q, wanted));
    if (narrowed && !projects.length) {
        return { ok: false, error: 'No project of the member matches that name, or they cannot open it.' };
    }
    const how: RowContext = { mineOnly: q.mineOnly ?? !narrowed, nameOf: names(d), now: today() };
    const rows: Array<Record<string, unknown>> = [];
    for (const project of projects) rows.push(...await projectRows(d, project, q, how));
    rows.sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
    return {
        ok: true,
        scope: how.mineOnly ? 'given to the member, or made by them and given to nobody' : 'every task of the project',
        tasks: rows.slice(0, TASKS_MAX),
        ...(rows.length > TASKS_MAX ? { more: rows.length - TASKS_MAX } : {}),
        ...(rows.length ? {} : { message: 'No open tasks.' }),
    };
}

/** What the extractor or a person wrote for one action item, by the allow-list. */
function actionItemsOf(note: NoteRow): Array<{ id: string, text: string, assignee: string, due: string | null, done: boolean }> {
    const items = Array.isArray(note.actionItems) ? note.actionItems as Array<Record<string, unknown>> : [];
    return items.flatMap((item, index) => {
        if (!item || typeof item !== 'object') return [];
        const text = clip(item.text);
        if (!text) return [];
        const id = typeof item.id === 'string' && item.id ? item.id : `legacy-index:${index}`;
        return [{ id, text, assignee: clip(item.assignee, 120), due: dayOf(item.due), done: item.done === true }];
    }).slice(0, ACTION_ITEMS_MAX);
}

/** For a note filed in a project the member can read: which items became a task, and that task's status. */
async function followTasks(d: Required<WorkDeps>, note: NoteRow, projects: Map<string, WorkProject>) {
    const out = new Map<string, string>();
    const project = note.projectId ? projects.get(note.projectId) : undefined;
    if (!project) return out;
    const created = await d.tasksFromMeeting(project.id, note.id);
    if (!created.size) return out;
    const { createdTaskFor } = nodeRequire('./taskFromMeeting') as { createdTaskFor: (m: Map<string, string>, id: string, text: unknown) => string | null };
    const { tasks } = await d.listBoard(project.id);
    const statusOf = new Map((tasks || []).map((t) => [t.id, t.status]));
    for (const item of actionItemsOf(note)) {
        const taskId = createdTaskFor(created, item.id, item.text);
        const status = taskId ? statusOf.get(taskId) : undefined;
        if (status) out.set(item.id, status);
    }
    return out;
}

export type MeetingQuery = { userId: string, req?: unknown, query?: string, projectId?: string, limit?: number };
/** What the model reads: the meeting notes, or a sentence that says why there are none. */
export type MeetingList = { ok: boolean, error?: string, meetings?: Array<Record<string, unknown>>, note?: string, message?: string };

type MeetingScope = { q: MeetingQuery, access: Access, projects: Map<string, WorkProject> };

/** The notes that may be shown: the member's own list and the ones filed in their projects, or only those of the project asked for. */
async function candidateCards(d: Required<WorkDeps>, { q, access, projects }: MeetingScope): Promise<NoteCard[]> {
    const cards = new Map<string, NoteCard>();
    if (!q.projectId) for (const card of await d.listNotes(q.userId, access)) cards.set(card.id, card);
    for (const project of q.projectId ? [projects.get(q.projectId) as WorkProject] : projects.values()) {
        for (const card of await d.listProjectMeetings(project.id)) if (!cards.has(card.id)) cards.set(card.id, card);
    }
    return [...cards.values()];
}

/** One action item as the model reads it; the task it became decides whether it is done. */
function actionItemView(item: ReturnType<typeof actionItemsOf>[number], taskStatus: string | undefined): Record<string, unknown> {
    const done = taskStatus ? taskStatus === 'done' : item.done;
    return {
        text: item.text,
        ...(item.assignee ? { assignee: item.assignee } : {}),
        due: item.due,
        done,
        ...(taskStatus ? { task: STATUS_WORD[taskStatus] || taskStatus } : {}),
        ...(!done && item.due && item.due < today() ? { overdue: true } : {}),
    };
}

/** One meeting note as the model reads it, by the allow-list. */
function meetingView(note: NoteRow, card: NoteCard, project: WorkProject | undefined, followed: Map<string, string>): Record<string, unknown> {
    return {
        title: clip(note.title, 200) || '(untitled meeting)',
        date: dayOf(note.createdAt ?? card.createdAt),
        ...(project ? { project: clip(project.name, 120) } : {}),
        actionItems: actionItemsOf(note).map((item) => actionItemView(item, followed.get(item.id))),
    };
}

/** The first `limit` of the picked notes this member may read, each read through the store's own rule. */
async function readPicked(d: Required<WorkDeps>, picked: NoteCard[], limit: number, { q, access, projects }: MeetingScope): Promise<Array<Record<string, unknown>>> {
    const meetings: Array<Record<string, unknown>> = [];
    for (const card of picked) {
        if (meetings.length >= limit) break;
        // The store's read rule decides, again, for this member: a card is only a candidate.
        const note = await d.readNote(card.id, q.userId, access);
        if (!note || (q.projectId && note.projectId !== q.projectId)) continue;
        const followed = await followTasks(d, note, projects);
        meetings.push(meetingView(note, card, note.projectId ? projects.get(note.projectId) : undefined, followed));
    }
    return meetings;
}

/**
 * The member's most recent meeting notes (newest first), each with its action
 * items; `projectId` keeps the ones filed in that project, `query` the ones
 * with it in the title.
 */
export async function listMeetings(deps: WorkDeps, q: MeetingQuery): Promise<MeetingList> {
    const d = resolve(deps);
    const access: Access = { orgIds: await d.orgIdsOf(q.req), userGroupIds: await d.userGroups(q.userId) };
    const projects = new Map((await readableProjects(d, q.userId)).map((p) => [p.id, p]));
    if (q.projectId && !projects.has(q.projectId)) return { ok: false, error: 'The member cannot open this project.' };
    const scope: MeetingScope = { q, access, projects };
    const wanted = clip(q.query, QUERY_MAX).toLowerCase();
    const limit = Math.min(Math.max(Number(q.limit) || 5, 1), MEETINGS_MAX);
    const picked = (await candidateCards(d, scope))
        .filter((c) => (c.status ?? 'completed') === 'completed' && (!wanted || String(c.title || '').toLowerCase().includes(wanted)))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const meetings = await readPicked(d, picked, limit, scope);
    return {
        ok: true,
        meetings,
        ...(picked.length > meetings.length && meetings.length >= limit ? { note: 'Older meetings were left out; ask with a word from the title.' } : {}),
        ...(meetings.length ? {} : { message: wanted ? `No meeting note with "${wanted}" in its title.` : 'No meeting notes yet.' }),
    };
}

/** What one meeting read hands the model at most; a longer transcript is cut there (the team chat's read does the same). */
export const MEETING_READ_MAX = 30_000;
/** How many of a project's meeting notes are looked through. */
const PROJECT_MEETINGS_FETCH = 200;
const NOT_IN_PROJECT = 'There is no such meeting note in this project, or the member cannot open it.';

/** A meeting note as a name on a list: id, title and date, nothing of its content. */
export type MeetingCard = { id: string, title: string, date: string | null };
/** The meeting notes filed in one project: the readable ones and the ones still being processed, each newest first. */
export type ProjectMeetings = { project: WorkProject, meetings: MeetingCard[], processing: MeetingCard[] };
export type ProjectMeetingQuery = { userId: string, req?: unknown, projectId?: string | null, id?: string, title?: string };
/** What the model reads: one meeting note, or a sentence (and for a title several notes match, their cards). */
export type MeetingRead = { ok: boolean, error?: string, id?: string, title?: string, date?: string | null, content?: string, note?: string, message?: string, matches?: MeetingCard[] };

const isDone = (c: { status?: string | null }): boolean => (c.status ?? 'completed') === 'completed';
const cardOf = (c: NoteCard): MeetingCard => ({ id: String(c.id), title: clip(c.title, 200) || '(untitled meeting)', date: dayOf(c.createdAt) });
const newestFirst = (a: NoteCard, b: NoteCard): number => String(b.createdAt || '').localeCompare(String(a.createdAt || ''));

/** The project, when this member may read what is filed in it (the gates listMeetings applies to a project), else null. */
async function memberProject(d: Required<WorkDeps>, userId: string, projectId: string | null | undefined): Promise<WorkProject | null> {
    if (!projectId) return null;
    return (await readableProjects(d, userId, (p) => p.id === projectId))[0] ?? null;
}

/** The meeting notes filed in a project the member can read, as cards; null when they cannot read the project. */
export async function projectMeetings(deps: WorkDeps, q: { userId: string, projectId?: string | null }): Promise<ProjectMeetings | null> {
    const d = resolve(deps);
    const project = await memberProject(d, q.userId, q.projectId);
    if (!project) return null;
    const cards = [...await d.listProjectMeetings(project.id, PROJECT_MEETINGS_FETCH)].sort(newestFirst);
    return { project, meetings: cards.filter(isDone).map(cardOf), processing: cards.filter((c) => !isDone(c)).map(cardOf) };
}

/** The note a call names: its `id`, or the one note of the project with `title` in its title; else the refusal. */
async function namedMeeting(d: Required<WorkDeps>, project: WorkProject, q: ProjectMeetingQuery): Promise<{ id: string } | { refusal: MeetingRead }> {
    const id = clip(q.id, QUERY_MAX);
    if (id) return { id };
    const wanted = clip(q.title, QUERY_MAX).toLowerCase();
    if (!wanted) return { refusal: { ok: false, error: 'Give the id of a meeting note linked to this project, or a word from its title.' } };
    const hits = (await d.listProjectMeetings(project.id, PROJECT_MEETINGS_FETCH))
        .filter((c) => String(c.title || '').toLowerCase().includes(wanted)).sort(newestFirst);
    if (!hits.length) return { refusal: { ok: false, error: `No meeting note linked to this project has "${wanted}" in its title.` } };
    if (hits.length > 1) return { refusal: { ok: false, error: 'Several meeting notes match: call again with the id of the one you mean.', matches: hits.slice(0, MEETINGS_MAX).map(cardOf) } };
    return { id: String(hits[0]?.id) };
}

/**
 * One meeting note filed in the chat's project, read as the member: its
 * summary, decisions, open questions and action items, then the transcript.
 * A note filed elsewhere (or nowhere) is refused, even one the member owns.
 */
export async function readProjectMeeting(deps: WorkDeps, q: ProjectMeetingQuery): Promise<MeetingRead> {
    const d = resolve(deps);
    if (!q.projectId) return { ok: false, error: 'This chat does not belong to a project, so no meeting notes are linked to it.' };
    const project = await memberProject(d, q.userId, q.projectId);
    if (!project) return { ok: false, error: 'The member cannot open this project.' };
    const named = await namedMeeting(d, project, q);
    if ('refusal' in named) return named.refusal;
    const access: Access = { orgIds: await d.orgIdsOf(q.req), userGroupIds: await d.userGroups(q.userId) };
    // The store's read rule decides for this member, and the note must be filed in THIS project.
    const note = await d.readNote(named.id, q.userId, access);
    if (!note || note.projectId !== project.id) return { ok: false, error: NOT_IN_PROJECT };
    if (!isDone(note)) return { ok: false, error: 'This meeting note is still being processed and cannot be read yet.' };
    const { meetingText } = nodeRequire('./chatTaggedItems') as { meetingText: (n: NoteRow) => string };
    const text = meetingText(note);
    const cut = text.length > MEETING_READ_MAX;
    return {
        ok: true,
        id: String(note.id),
        title: clip(note.title, 200) || '(untitled meeting)',
        date: dayOf(note.createdAt),
        content: cut ? `${text.slice(0, MEETING_READ_MAX)}\n…` : text,
        ...(cut ? { note: 'The transcript was cut short here.' } : {}),
        ...(text.trim() ? {} : { message: 'This meeting note holds no summary, action items or transcript.' }),
    };
}
