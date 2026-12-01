// @typecheck strict
'use strict';
const crypto = require('crypto');
const express = require('express');
const { z } = require('../../utils/zod');
const { validate } = require('../../core/http/validate');
const { projectAccessDeps } = require('./roleGate');
const { badRequest, conflict, notFound } = require('../../core/http/errors');
const { isAloneInProject } = require('../../projects/chatAudience');
const { bestEffort } = require('../../utils/bestEffort');
const { sessionUser } = require('../../core/http/sessionUser');
const STATUSES = ['todo', 'doing', 'done'];
/**
 * @typedef {{ id: string, title: string, status: string, wipLimit: number | null }} BoardColumn
 * @typedef {Parameters<typeof projectAccessDeps>[0] & {
 *   boards?: typeof import('../../stores/projectBoardStore'),
 *   crypto?: { forProject: typeof import('../../projects/chatCrypto').forProject },
 *   emit?: typeof import('../../core/projectFeed').emitProjectEvent,
 *   taskStoreFor?: typeof import('../../stores/projectTaskStore').makeProjectTaskStore,
 *   listAudience?: (project: { id: string, ownerId?: string | null }) => Promise<string[] | null>,
 *   audit?: typeof import('../../stores/projectStore').logActivity,
 * }} BoardDeps
 */
/** @type {BoardColumn[]} */
const DEFAULT_COLUMNS = STATUSES.map(id => ({ id, title: '', status: id, wipLimit: /** @type {number | null} */ (null) }));
const Column = z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/), title: z.string().trim().max(80), status: z.enum(STATUSES), wipLimit: z.number().int().min(1).max(100).nullable() }).strict();
const Config = z.object({ version: z.number().int().min(0), columns: z.array(Column).min(3).max(20) }).strict();
const Move = z.object({ columnId: z.string().max(80), beforeId: z.string().max(200).nullable().default(null) }).strict();
const Create = z.object({ columnId: z.string().max(80), title: z.string().trim().min(1).max(200) }).strict();
/**
 * @param {{ id: string, status: string }} task
 * @param {BoardColumn[]} columns
 * @param {Record<string, string>} assignments
 */
function columnFor(task, columns, assignments) {
    return columns.find(c => c.id === assignments[task.id] && c.status === task.status) || columns.find(c => c.status === task.status);
}
/** @param {BoardDeps} [deps] */
function makeBoardRouter(deps = {}) {
    const router = express.Router({ mergeParams: true });
    const { requireRole, getProject } = projectAccessDeps(deps);
    const boards = () => deps.boards || require('../../stores/projectBoardStore');
    const load = async (/** @type {import('express').Request<{ id: string }>} */ req) => {
        const project = await getProject(req.params.id);
        if (!project) throw notFound();
        if (project.kind === 'solution') throw conflict('SOLUTION_HOLDS_NO_TASKS', 'A Studio Solution holds no tasks.');
        const box = await (deps.crypto || require('../../projects/chatCrypto')).forProject(project);
        const seal = (/** @type {BoardColumn[]} */ columns) => box.sealContent('board', 'columns', JSON.stringify(columns));
        /** @type {(row: Record<string, any> | null) => BoardColumn[]} */
        const decode = row => row ? JSON.parse(box.openContent('board', 'columns', row.columns_sealed)) : DEFAULT_COLUMNS;
        return { project, box, seal, decode };
    };
    /**
     * @param {string} id
     * @param {string} kind
     * @param {string} actorId
     * @param {string} [targetId]
     */
    const emit = async (id, kind, actorId, targetId = id) => {
        try { await (deps.emit || require('../../core/projectFeed').emitProjectEvent)(id, { kind, actorId, targetType: kind === 'task.board.updated' ? 'project' : 'project_task', targetId, payload: { taskId: targetId } }); } catch (err) { bestEffort('routes/projects/board:emit', err); /* query refetch recovers */ }
    };
    router.get('/:id/board', requireRole('viewer'), async (/** @type {import('express').Request<{ id: string }>} */ req, /** @type {import('express').Response} */ res) => {
        const { decode } = await load(req);
        const row = await boards().read(req.params.id);
        res.set('Cache-Control', 'no-store').json({ columns: decode(row), assignments: row?.assignments || {}, version: row?.version || 0 });
    });
    router.put('/:id/board', requireRole('editor'), validate({ body: Config }), async (/** @type {import('express').Request<{ id: string }>} */ req, /** @type {import('express').Response} */ res) => {
        const { columns, version } = req.body;
        if (new Set(columns.map((/** @type {BoardColumn} */ c) => c.id)).size !== columns.length || STATUSES.some(s => !columns.some((/** @type {BoardColumn} */ c) => c.status === s))) throw badRequest('invalid_columns', 'Keep at least one column for each status, with unique column IDs.');
        const { seal, decode } = await load(req);
        const result = await boards().change(req.params.id, seal(DEFAULT_COLUMNS), async (row, client) => {
            if (row.version !== version) throw conflict('board_changed', 'The board changed. Reload it before saving your columns.');
            const old = decode(row);
            const all = await (deps.taskStoreFor || require('../../stores/projectTaskStore').makeProjectTaskStore)(client).listSearchTasks(req.params.id);
            for (const listed of all) {
                const task = /** @type {NonNullable<typeof listed>} */ (listed); // mapped from rows, never null
                const from = columnFor(task, old, row.assignments);
                const to = columns.find((/** @type {BoardColumn} */ c) => c.id === from?.id);
                if (!to || to.status !== task.status) throw conflict('column_not_empty', 'Move all tasks out of this column before removing it or changing its status.');
            }
            row.columns_sealed = seal(columns);
            return { columns, assignments: row.assignments };
        });
        await emit(req.params.id, 'task.board.updated', sessionUser(req).id);
        res.json(result);
    });
    router.post('/:id/board/tasks', requireRole('editor'), validate({ body: Create }), async (/** @type {import('express').Request<{ id: string }>} */ req, /** @type {import('express').Response} */ res) => {
        const { seal, decode, box, project } = await load(req);
        const id = crypto.randomUUID();
        // Somebody working alone has every task they write down; with colleagues it starts unassigned.
        const userId = sessionUser(req).id;
        const assigneeIds = await isAloneInProject(project, userId, deps.listAudience) ? [userId] : [];
        const result = await boards().change(req.params.id, seal(DEFAULT_COLUMNS), async (row, client) => {
            const column = decode(row).find(c => c.id === req.body.columnId);
            if (!column) throw notFound();
            const store = (deps.taskStoreFor || require('../../stores/projectTaskStore').makeProjectTaskStore)(client);
            await store.createTask({ id, assigneeIds, projectId: req.params.id, title: box.sealTitle(id, req.body.title), description: box.sealContent(id, id, ''), status: column.status, createdBy: sessionUser(req).id });
            row.assignments[id] = column.id;
            return { id };
        });
        try { await (deps.audit || require('../../stores/projectStore').logActivity)(req.params.id, sessionUser(req).id, 'task.created', { targetType: 'project_task', targetId: id }); } catch (err) { bestEffort('routes/projects/board:makeBoardRouter', err); /* activity must not turn a saved task into a failed create */ }
        await emit(req.params.id, 'task.created', sessionUser(req).id, id);
        res.status(201).json(result);
    });
    router.patch('/:id/board/tasks/:taskId', requireRole('editor'), validate({ body: Move }), async (/** @type {import('express').Request<{ id: string, taskId: string }>} */ req, /** @type {import('express').Response} */ res) => {
        const { seal, decode } = await load(req);
        const result = await boards().change(req.params.id, seal(DEFAULT_COLUMNS), async (row, client) => {
            const columns = decode(row);
            const column = columns.find(c => c.id === req.body.columnId);
            if (!column) throw notFound();
            const store = (deps.taskStoreFor || require('../../stores/projectTaskStore').makeProjectTaskStore)(client);
            const target = req.body.beforeId ? await store.getTask(req.params.id, req.body.beforeId) : null;
            if (req.body.beforeId && (!target || columnFor(target, columns, row.assignments)?.id !== column.id || target.id === req.params.taskId)) throw badRequest('invalid_position', 'The destination task is no longer in this column.');
            if (!(await store.moveTask(req.params.id, req.params.taskId, { status: column.status, beforeId: req.body.beforeId }))) throw notFound();
            row.assignments[req.params.taskId] = column.id;
            return { ok: true };
        });
        await emit(req.params.id, 'task.updated', sessionUser(req).id, req.params.taskId);
        res.json(result);
    });
    return router;
}
/** @typedef {import('express').Router & Record<string, unknown>} RouterExports */
module.exports = makeBoardRouter();
/** @type {RouterExports} */ (module.exports).makeBoardRouter = makeBoardRouter;
/** @type {RouterExports} */ (module.exports).columnFor = columnFor;
