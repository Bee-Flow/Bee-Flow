/**
 * The tools a person's own chat gets to see their work (projects/workView.mts
 * reads it): their open tasks across their projects, one project's tasks, and
 * their recent meeting notes with the action items. Read only: nothing is
 * made or changed here. Offered by routes/ai/directChat/toolStackAssembly.js
 * and run by usecases/ai/directChat/toolExecSteps.js, as the person who chats.
 */

import { createRequire } from 'node:module';
import { listMeetings, listTasks, type MeetingQuery, type TaskQuery, type WorkDeps } from './workView.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log') as { warn: (msg: string) => void };

export const WORK_TOOL_NAMES: ReadonlySet<string> = new Set(['list_my_tasks', 'list_my_meetings']);

export const WORK_TOOLS = Object.freeze([
    {
        type: 'function',
        function: {
            name: 'list_my_tasks',
            description: 'List the open tasks of the user in the projects they are a member of: { ok, tasks: [{ title, project, status, due, overdue?, assignees }] }, earliest deadline first. '
                + 'Use it whenever the user asks about their tasks, to-dos, deadlines, what is open or late, or the state of a project. '
                + 'Without `project` it returns the tasks given to the user (and the ones they made and gave to nobody) across all their projects; '
                + 'with `project` (a word from the project\'s name) it returns every open task of that project, whoever has it. Read only.',
            parameters: {
                type: 'object',
                properties: {
                    project: { type: 'string', description: 'A word from the project\'s name, to list that project\'s tasks (optional).' },
                    mine_only: { type: 'boolean', description: 'Only the user\'s own tasks. Default: true without project, false with project.' },
                    include_done: { type: 'boolean', description: 'Also the recently finished tasks (default false).' },
                },
                required: [],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'list_my_meetings',
            description: 'List the most recent meeting notes the user can open, newest first, each with its action items: '
                + '{ ok, meetings: [{ title, date, project?, actionItems: [{ text, assignee?, due, done, task?, overdue? }] }] }. '
                + 'An action item that became a task shows that task\'s state (`task`); `done` follows it. '
                + 'Use it when the user asks about meetings, what was agreed, or open action points. Read only.',
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'A word from the meeting title (optional).' },
                    limit: { type: 'integer', minimum: 1, maximum: 10, description: 'How many meetings (default 5).' },
                },
                required: [],
            },
        },
    },
]);

export const isWorkTool = (name: string): boolean => WORK_TOOL_NAMES.has(name);

type Gates = {
    moduleActive: (id: string) => Promise<boolean>,
    capability: (id: string, ctx: { userId: string, orgId: string | null, session: unknown, req: unknown }) => Promise<boolean>,
    projectsSwitchedOn: () => Promise<boolean>,
};

const realGates = (): Gates => ({
    moduleActive: (id) => nodeRequire('../modules').isModuleActive(id),
    capability: (id, ctx) => nodeRequire('../core/entitlements/entitlements').hasCapability(id, ctx),
    projectsSwitchedOn: async () => (await nodeRequire('../stores/configStore').getConfig('feature_projects_enabled')) !== false,
});

/**
 * The tools this person is offered: the tasks tool where the projects area is
 * open to them (the gates of the /api/projects mount: module, capability and
 * the operator's switch), the meetings tool where meeting notes are (module and
 * capability of /api/transcriptions). A gate that cannot be read offers nothing.
 */
export async function offeredWorkTools(who: { userId: string, orgId?: string | null, session?: unknown, req?: unknown }, gates: Gates = realGates()) {
    const ctx = { userId: who.userId, orgId: who.orgId ?? null, session: who.session ?? null, req: who.req ?? null };
    const out: typeof WORK_TOOLS[number][] = [];
    try {
        if (await gates.moduleActive('projects') && await gates.capability('projects', ctx) && await gates.projectsSwitchedOn()) out.push(WORK_TOOLS[0]);
        if (await gates.moduleActive('meetingNotes') && await gates.capability('meeting_notes', ctx)) out.push(WORK_TOOLS[1]);
    } catch (err) {
        log.warn(`[WorkTools] not offered: ${(err as Error)?.message}`);
        return [];
    }
    return out;
}

type Ctx = { userId?: string | null, req?: unknown };

/** What list_my_tasks was asked, with every argument type-checked (the model can send anything). */
function taskQueryOf(userId: string, a: Record<string, unknown>): TaskQuery {
    return {
        userId,
        project: typeof a.project === 'string' ? a.project : undefined,
        mineOnly: typeof a.mine_only === 'boolean' ? a.mine_only : undefined,
        includeDone: a.include_done === true,
    };
}

/** What list_my_meetings was asked, type-checked the same way. */
function meetingQueryOf(userId: string, req: unknown, a: Record<string, unknown>): MeetingQuery {
    return { userId, req, query: typeof a.query === 'string' ? a.query : undefined, limit: Number(a.limit) || undefined };
}

/** One call, as the person who chats; a failure is a sentence for the model, never an internal error. */
export async function executeWorkTool(name: string, args: unknown, ctx: Ctx, deps: WorkDeps = {}): Promise<Record<string, unknown>> {
    const userId = typeof ctx?.userId === 'string' ? ctx.userId : '';
    if (!userId || !isWorkTool(name)) return { ok: false, error: 'That tool is not available here.' };
    const a = args && typeof args === 'object' ? args as Record<string, unknown> : {};
    try {
        if (name === 'list_my_tasks') return await listTasks(deps, taskQueryOf(userId, a));
        return await listMeetings(deps, meetingQueryOf(userId, ctx.req, a));
    } catch (err) {
        log.warn(`[WorkTools] ${name} failed: ${(err as { code?: string })?.code || (err as Error)?.message}`);
        return { ok: false, error: 'Your work could not be read just now.' };
    }
}
