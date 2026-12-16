/**
 * A direct-chat host extra (turnSchema.js). A genuine connector session must
 * advertise this version before the Hub offers page sharing. Keep this parser
 * independent of both the model runtime and the UI.
 */
import { createRequire } from 'node:module';
import { z } from 'zod';

const nodeRequire = createRequire(import.meta.url);
const unsafe = /(?:[a-z][a-z0-9+.-]*:\/\/|\b(?:www\.|mailto:|data:|javascript:|blob:|file:|tel:)|(?:^|\s)\/\/|<\/?[a-z!][^>]*>|[\p{Cc}\u200b\u202a-\u202e\u2066-\u2069\ufeff])/iu;
export const pageLine = (max: number) => z.string().max(max).refine(s => !!s.trim() && !unsafe.test(s));
const pageShape = z.strictObject({
    app: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    label: pageLine(100),
    title: pageLine(200).optional(),
    sections: z.array(z.strictObject({ label: pageLine(100), items: z.array(pageLine(400)).max(25) })).max(12),
});

const pageId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const hexId = z.string().regex(/^[a-f0-9]{32}$/);
function inBudget(page: z.infer<typeof pageShape>): boolean {
    let size = page.app.length + page.label.length + (page.title?.length || 0);
    for (const section of page.sections) {
        size += section.label.length + section.items.reduce((n, item) => n + item.length, 0);
    }
    return size <= 12000;
}
const toolPageShape = pageShape.extend({
    pageId, screenOnly: z.literal(true).optional(), flow: z.literal(true).optional(),
    approval: z.enum(['always', 'safe', 'remember', 'all']).default('always'),
    controls: z.array(z.strictObject({
        id: pageId, label: pageLine(100), kind: z.enum(['focus', 'fill', 'activate']),
    })).max(50),
}).refine(value => new Set(value.controls.map(control => control.id)).size === value.controls.length)
    .refine(value => value.flow || value.approval === 'always' || value.approval === 'safe');
const binding = {
    id: hexId, pageId, conversationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), oneSpaceSessionId: hexId,
};
export const OneSpaceDecision = z.strictObject({ ...binding, approved: z.boolean() });
export const OneSpaceResult = z.strictObject({
    ...binding, status: z.enum(['applied', 'denied', 'stale', 'busy', 'failed']),
    oneSpacePage: toolPageShape.refine(inBudget).optional(),
});
export type Decision = z.infer<typeof OneSpaceDecision>;
export type Result = z.infer<typeof OneSpaceResult>;
export type ToolPage = z.infer<typeof toolPageShape> & { sessionId: string };
export type Page = z.infer<typeof pageShape> | ToolPage;
type Connector = { orgId: string; ncUid: string };

export function connectorOf(req: unknown): Connector | null {
    if (!oneSpaceAvailable(req)) return null;
    return (req as { connectorAuth: Connector }).connectorAuth;
}

/** Set only by establishConnectorSession after verifying the connector JWT. */
export function oneSpaceAvailable(req: unknown): boolean {
    const session = (req as { connectorAuth?: { orgId?: unknown; ncUid?: unknown } })?.connectorAuth;
    return typeof session?.orgId === 'string' && !!session.orgId && typeof session.ncUid === 'string' && !!session.ncUid;
}

// Standalone installations work offline. In a cluster, live operations
// require a shared receipt channel. Never silently fall back to local tickets.
export function actionMode(): 'single' | 'shared' | 'read-only' {
    const mode = process.env.ONESPACE_ACTIONS || (process.env.KUBERNETES_SERVICE_HOST ? 'shared' : 'single');
    if (mode === 'single') return mode;
    if (mode === 'shared' && process.env.REDIS_URL && process.env.SESSION_SECRET) {
        const { getRedis } = nodeRequire('../../db.js') as typeof import('../../db.js');
        if (getRedis()?.status === 'ready') return mode;
    }
    return 'read-only';
}

export function oneSpaceCapabilities(req: unknown) {
    if (!oneSpaceAvailable(req)) return {};
    return actionMode() === 'read-only' ? { oneSpacePageVersion: 1 }
        : { oneSpacePageVersion: 2, oneSpaceScreenOnly: true, oneSpaceFlow: true, oneSpaceDocument: true };
}

// Only the verified request can opt out of integration discovery. Keep the
// page itself out of the request and prevent later chat turns inheriting it.
const screens = new WeakSet<object>();
const planners = new WeakSet<object>();
export const plannerTurn = (req: object): boolean => planners.has(req);
function markSurface(req: object, page: Page) {
    if (!('controls' in page)) return;
    if (page.screenOnly) screens.add(req);
    if (page.app === 'planner') planners.add(req);
}
export const screenOnlyTurn = (req: object): boolean => screens.has(req);

function refuse(status = 400): never {
    const { HttpError } = nodeRequire('../http/errors.js') as { HttpError: new (code: number, name: string, message: string) => Error };
    throw new HttpError(status, 'onespace_page_unavailable', 'This page cannot be used in this chat.');
}

function pageFrom(value: unknown, version: unknown, sessionId: unknown): Page {
    const parsed = version === 1 ? pageShape.safeParse(value) : toolPageShape.safeParse(value);
    if (!parsed.success) return refuse();
    const page = parsed.data;
    if (!inBudget(page)) return refuse();
    if (version === 1 && sessionId === undefined) return page;
    const session = hexId.safeParse(sessionId);
    if (!session.success || !('controls' in page)) return refuse();
    return { ...page, sessionId: session.data };
}

function incompatible(body: Record<string, unknown>) {
    return body.incognito || body.createImage || body.modelTier === 'swarm' || body.formAnswers || body.a2uiAction;
}

/** Remove the snapshot from the ordinary turn bag before titles, summaries,
 * skills, logs or preference readers see it. Flags affect this request only. */
export function takeOneSpacePage(req: { body: Record<string, unknown> }): Page | null {
    const body = req.body;
    if (body.oneSpacePage === undefined && body.oneSpacePageVersion === undefined && body.oneSpaceSessionId === undefined) return null;
    const value = body.oneSpacePage;
    const version = body.oneSpacePageVersion;
    const sessionId = body.oneSpaceSessionId;
    delete body.oneSpaceSessionId;
    delete body.oneSpacePage;
    delete body.oneSpacePageVersion;
    if (!oneSpaceAvailable(req)) return refuse(403);
    if (version === 2 && actionMode() === 'read-only') return refuse(403);
    if ((version !== 1 && version !== 2) || typeof body.message !== 'string' || !body.message.trim()) return refuse();
    if (incompatible(body)) return refuse();
    const page = pageFrom(value, version, sessionId);
    markSurface(req, page);
    delete body.chatSignalsNotice;
    Object.assign(body, {
        memoryReadEnabled: false, memoryWriteEnabled: false, chatSignalsOptOut: true,
        webSearchEnabled: false, browseWebEnabled: false, askFormUi: false, a2uiUi: false,
    });
    return page;
}
