/**
 * The one-time "this runs with your own connections" notice
 * (core/automationRunner/callerNotice.js), split out of routes/automation/runs.js,
 * which mounts this router in the old place so the route table keeps its order.
 *
 *   GET  /:id/caller-notice        what the notice says for the viewer
 *   POST /:id/caller-notice/seen   { items, agentId? }: the items the person was
 *        SHOWN. Only what is still part of the notice is recorded, and a notice
 *        that changed since it was shown is refused (409), so nothing is ever
 *        acknowledged unseen.
 *
 * Who may confirm: anyone who may start the automation (a 'Can start' share or
 * more), or, with `agentId`, anyone who may use an agent the automation is bound
 * to: an agent's users may use its automations on their own connections
 * (automation/agentCallCaller.mts), and they confirm in the chat card.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, Response, Router } from 'express';

const nodeRequire = createRequire(import.meta.url);

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

interface AutomationRow { id: string; userId?: string; organizationId?: string | null; definition?: object }
interface Notice { applies: boolean; seen: boolean; providers: string[]; destinations: string[]; items: string[] }

export interface CallerNoticeDeps {
    getAutomation: (id: string) => Promise<AutomationRow | null>;
    markSeen: (userId: string, automationId: string, items: string[]) => Promise<unknown>;
    /** The viewer's role on the automation (automation/access roleFor). */
    roleOf: (automation: AutomationRow, userId: string, session: unknown) => Promise<string | null>;
    /** May the viewer use this agent, and is the automation bound to it? */
    agentWay: (automation: AutomationRow, userId: string, agentId: string) => Promise<boolean>;
    describe: (args: { automation: AutomationRow; userId: string; canEdit: boolean }) => Promise<Notice>;
}

const express = nodeRequire('express') as typeof import('express');
const { HttpError } = nodeRequire('../../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string, details?: object) => Error };
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { SeenBody } = nodeRequire('./runSchemas.js') as { SeenBody: unknown };
const { roleSatisfies } = nodeRequire('../../automation/access.js') as { roleSatisfies: (role: string | null, need: string) => boolean };

function defaultDeps(): CallerNoticeDeps {
    const store = nodeRequire('../../stores/automationStore.js');
    const { makeAutomationAccess } = nodeRequire('../../automation/access.js');
    const access = makeAutomationAccess({ store });
    const { describeNoticeFor } = nodeRequire('../../core/automationRunner/callerNotice.js');
    return {
        getAutomation: (id) => store.getAutomation(id),
        markSeen: (userId, automationId, items) => store.markCallerNoticeSeen(userId, automationId, items),
        roleOf: async (automation, userId, session) => (await access.roleFor(automation, userId, { session })).role || null,
        agentWay: async (automation, userId, agentId) => {
            if (!await store.hasAgentBinding(automation.id, agentId)) return false;
            return nodeRequire('../../automation/agentBinding.js').ownerMayUseAgent(userId, agentId);
        },
        describe: ({ automation, userId, canEdit }) => describeNoticeFor({ automation, userId, store, canEdit }),
    };
}

function sessionUserId(req: Request): string {
    return (req as unknown as { session: { user: { id: string } } }).session.user.id;
}

/** The viewer's way in, or null: a share ('run' and up), else an agent they may use. */
async function wayIn(deps: CallerNoticeDeps, req: Request, a: AutomationRow, agentId: string | null): Promise<{ canEdit: boolean } | null> {
    const userId = sessionUserId(req);
    const role = await deps.roleOf(a, userId, (req as unknown as { session?: unknown }).session || null);
    if (roleSatisfies(role, 'run')) return { canEdit: roleSatisfies(role, 'edit') };
    if (agentId && await deps.agentWay(a, userId, agentId)) return { canEdit: false };
    return null;
}

function forbidden(res: Response): void {
    res.status(403).json({ error: 'Forbidden', code: 'automation_forbidden', need: 'run' });
}

export function makeCallerNoticeRouter(deps: CallerNoticeDeps = defaultDeps()): Router {
    const router = express.Router();

    router.get('/:id/caller-notice', async (req: Request, res: Response) => {
        const a = await deps.getAutomation(String(req.params.id));
        if (!a) return res.status(404).json({ error: 'Not found' });
        const way = await wayIn(deps, req, a, null);
        if (!way) return forbidden(res);
        res.json(await deps.describe({ automation: a, userId: sessionUserId(req), canEdit: way.canEdit }));
    });

    router.post('/:id/caller-notice/seen', validate({ body: SeenBody }), async (req: Request, res: Response) => {
        const a = await deps.getAutomation(String(req.params.id));
        if (!a) return res.status(404).json({ error: 'Not found' });
        const body = req.body as { items: string[]; agentId?: string };
        const way = await wayIn(deps, req, a, body.agentId || null);
        if (!way) return forbidden(res);
        const userId = sessionUserId(req);
        const notice = await deps.describe({ automation: a, userId, canEdit: way.canEdit });
        const shown = new Set(body.items);
        const recorded = notice.items.filter((i) => shown.has(i));
        if (recorded.length !== notice.items.length) {
            throw new HttpError(409, 'caller_notice_changed', 'This automation changed since you read the notice. Read it again.', { items: notice.items });
        }
        await deps.markSeen(userId, a.id, recorded);
        res.json({ ok: true });
    });

    return router;
}
