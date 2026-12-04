/**
 * A person's connected drive folders (Nextcloud, OneDrive) for the live folder view of Documents, mounted at
 * /api/drive-connections. Every route needs a session; everything is the caller's own, in their own organisation
 * (auth/orgScope.js, re-read per request, never taken from the request). The logic is core/documents/drives/.
 *
 *   GET    /                    the caller's connections, and per provider what the organisation lets them connect
 *   GET    /browse              the folder picker: folders the caller's own drive account reaches, inside the policy
 *   POST   /                    connect a folder                         → { connection, alreadyConnected }
 *   GET    /:id                 one connection
 *   PATCH  /:id                 rename it in Bee Flow, or narrow its access
 *   DELETE /:id                 disconnect it
 *   GET    /:id/items           one level of it, live from the drive    ?parent=<ref>&page=<token>
 *   GET    /:id/file            one file of it, read-only, streamed      ?item=<ref>&download=1
 *   POST   /:id/working-copy    { item, create? } → { workingCopy: { documentId, version, access, inSync } | null }: Bee Flow's
 *                               working copy of a file ("Edit"; core/documents/drives/driveWorkingCopy.mts), brought up to date
 *                               with the drive; made with `create`, else null when there is none
 *   GET    /:id/preview         a Word, PowerPoint or .xls file as the converter's PDF (?item=<ref>&part=pdf: 200, or
 *                               202 with retryAfterMs, 503 renderer_unavailable, 415 preview_unsupported), a workbook as
 *                               a window of its grid (&part=grid&sheet=&rowsFrom=&rowsTo=); same gate and limit as /file
 *
 * Nothing about a folder or a file is stored beyond the connection itself, whose label and Nextcloud path are sealed
 * under the owner's encryption tier (a locked row lists with `locked: true` and no label). With DRIVE_CONNECTIONS_ENABLED off every
 * route answers 404. A drive that asked to slow down comes back as a 503 with Retry-After.
 */

import { createRequire } from 'node:module';
import { once } from 'node:events';
import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { browse, listItems, type BrowseQuery as PickerQuery } from '../core/documents/drives/driveListing.mts';
import { connect, disconnect, getConnection, overview, updateConnection, type ConnectBody as ConnectRequest } from '../core/documents/drives/driveConnect.mts';
import { openFile } from '../core/documents/drives/driveOpen.mts';
import { realWorkingCopyDeps, workingCopy, type WorkingCopyDeps } from '../core/documents/drives/driveWorkingCopy.mts';
import { driveGridPreview, drivePdfPreview, realDrivePreviewDeps, type DrivePreviewDeps } from '../core/documents/drives/drivePreview.mts';
import { gridRows, personLocale, sendNotReady } from './filePreviews.mts';
import { defaultDriveDeps, type DriveDeps } from '../core/documents/drives/driveDeps.mts';
import { drivesEnabled } from '../core/documents/drives/driveLimits.mts';
import { MAX_ID, MAX_LABEL } from '../core/documents/drives/drivePolicy.mts';
import type { Viewer } from '../core/documents/drives/driveAccess.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { bodyOf, queryOf } = nodeRequire('../core/http/schemaParts.js') as {
    bodyOf: <S extends import('zod').ZodRawShape>(shape: S, subject?: string) => import('zod').ZodType;
    queryOf: <S extends import('zod').ZodRawShape>(shape: S, subject?: string) => import('zod').ZodType;
};
const { z } = nodeRequire('../utils/zod.js') as { z: typeof import('zod').z };
const { contentDisposition } = nodeRequire('../core/http/contentDisposition.js') as { contentDisposition: (name: unknown, opts?: { inline?: boolean }) => string };
const { perUserRateLimit } = nodeRequire('../utils/perUserRateLimit.js') as {
    perUserRateLimit: (opts: { windowMs: number; max: number; name: string }) => RequestHandler;
};
const log = nodeRequire('../telemetry/log.js') as { warn: (msg: string) => void };
const { withDocumentEncryptionSession } = nodeRequire('../stores/lib/documentCrypto.js') as { withDocumentEncryptionSession: RequestHandler };

// ─── What a caller may send ─────────────────────────────────────────────

const PROVIDER = () => z.enum(['nextcloud', 'onedrive'], { error: () => 'provider is "nextcloud" or "onedrive".' });
const ACCESS = () => z.enum(['read', 'read_write'], { error: () => 'access is "read" or "read_write".' });
const REF = (what: string) => z.string({ error: `${what} is text.` }).max(MAX_ID, `${what} is too long.`);
const TOKEN = z.string({ error: 'page is the token of the previous answer.' }).max(8192, 'That page token is too long.');

const IdParams = z.object({ id: z.string().min(1).max(80, 'That is not a connection id.') }).strict();

const ConnectBody = bodyOf({
    provider: PROVIDER(),
    locationId: z.string().min(1).max(80).optional(),
    path: REF('path').optional(),
    driveId: REF('driveId').optional(),
    itemId: REF('itemId').optional(),
    label: z.string().max(MAX_LABEL, `A name is at most ${MAX_LABEL} characters.`).optional(),
    access: ACCESS().optional(),
}, 'Connecting a folder');

const PatchBody = bodyOf({
    label: z.string().max(MAX_LABEL, `A name is at most ${MAX_LABEL} characters.`).optional(),
    access: ACCESS().optional(),
}, 'Changing a connected folder').refine((b: unknown) => {
    const v = (b || {}) as { label?: string; access?: string };
    return v.label !== undefined || v.access !== undefined;
}, 'Send a label or an access to change.');

/** The query fields of a folder picker, shared with the administrator's picker (routes/orgDrivePolicy.mts). */
export function pickerQueryFields() {
    return {
        provider: PROVIDER(),
        parent: REF('parent').optional(),
        drive: REF('drive').optional(),
        view: z.enum(['mine', 'shared'], { error: () => 'view is "mine" or "shared".' }).optional(),
        page: TOKEN.optional(),
    };
}

const BrowseQuery = queryOf({ ...pickerQueryFields(), location: z.string().min(1).max(80).optional() }, 'The folder picker');

const ItemsQuery = queryOf({ parent: REF('parent').optional(), page: TOKEN.optional() }, 'A folder listing');
const FileQuery = queryOf({
    item: REF('item'),
    download: z.enum(['0', '1'], { error: () => 'download is 0 or 1.' }).optional(),
}, 'Opening a file');
const PreviewQuery = queryOf({
    item: REF('item'),
    part: z.enum(['pdf', 'grid'], { error: () => 'part is pdf or grid.' }),
    sheet: z.string({ error: 'sheet is the name of a sheet of the workbook.' }).min(1).max(100, 'sheet is the name of a sheet of the workbook.').optional(),
    rowsFrom: z.coerce.number({ error: 'rowsFrom is the first row to send, from 1.' }).int().min(1).max(1_048_576).optional(),
    rowsTo: z.coerce.number({ error: 'rowsTo is the last row to send, from 1.' }).int().min(1).max(1_048_576).optional(),
}, 'A file preview');
const NoQuery = queryOf({}, 'This request');
const WorkingCopyBody = bodyOf({
    item: REF('item'),
    create: z.boolean({ error: 'create is true or false.' }).optional(),
}, 'A working copy of a file');

// ─── The router ─────────────────────────────────────────────────────────

export interface DriveRouterDeps {
    requireAuth?: RequestHandler;
    drive?: () => DriveDeps;
    /** The caller's own organisation, or null. */
    homeOrgOf?: (req: Request) => Promise<string | null>;
    /** The library and the rest a working copy needs (driveWorkingCopy.mts); its drive is this router's. */
    copies?: () => Omit<WorkingCopyDeps, 'drive'>;
    /** The converter and the workbook reader of the Office preview, plus the person's language. */
    preview?: () => DrivePreviewDeps & { localeOf?: (req: Request, userId: string) => Promise<string> };
}

async function realHomeOrg(req: Request): Promise<string | null> {
    const { orgScope } = nodeRequire('../auth/orgScope.js') as { orgScope: (r: Request, o: { strict: boolean }) => Promise<{ homeOrgId: string | null }> };
    return (await orgScope(req, { strict: true })).homeOrgId;
}

type IdReq = Request<{ id: string }>;

export function makeDriveConnectionsRouter(deps: DriveRouterDeps = {}): Router {
    const router = express.Router();
    const requireAuth: RequestHandler = deps.requireAuth || (nodeRequire('../auth/permissions.js') as { requireAuth: RequestHandler }).requireAuth;
    const drive = deps.drive || defaultDriveDeps;
    const homeOrgOf = deps.homeOrgOf || realHomeOrg;
    const readLimit = perUserRateLimit({ name: 'drive-read', windowMs: 60_000, max: 240 });
    const openLimit = perUserRateLimit({ name: 'drive-open', windowMs: 60_000, max: 60 });
    const changeLimit = perUserRateLimit({ name: 'drive-change', windowMs: 60_000, max: 30 });

    router.use((_req: Request, _res: Response, next: NextFunction) => {
        if (!drivesEnabled()) return next(new HttpError(404, 'not_found', 'Not found'));
        return next();
    });
    // The owner's session key for a zero-knowledge organisation: labels and paths are sealed with it.
    router.use(withDocumentEncryptionSession);

    async function viewerOf(req: Request): Promise<Viewer> {
        const userId = (req as Request & { session?: { user?: { id?: string } } }).session?.user?.id;
        if (!userId) throw new HttpError(401, 'unauthorized', 'Authentication required');
        const orgId = await homeOrgOf(req);
        if (!orgId) throw new HttpError(403, 'drive_no_organisation', 'Connected folders belong to an organisation, and this account has none.');
        return { userId, orgId };
    }

    router.get('/', requireAuth, readLimit, validate({ query: NoQuery }), async (req: Request, res: Response) => {
        res.json(await overview(drive(), await viewerOf(req)));
    });

    router.get('/browse', requireAuth, readLimit, validate({ query: BrowseQuery }), async (req: Request, res: Response) => {
        res.json(await browse(drive(), await viewerOf(req), req.query as unknown as PickerQuery));
    });

    router.post('/', requireAuth, changeLimit, validate({ body: ConnectBody }), async (req: Request, res: Response) => {
        const result = await connect(drive(), await viewerOf(req), req.body as ConnectRequest);
        res.status(result.alreadyConnected ? 200 : 201).json(result);
    });

    router.get('/:id', requireAuth, readLimit, validate({ params: IdParams, query: NoQuery }), async (req: IdReq, res: Response) => {
        res.json({ connection: await getConnection(drive(), await viewerOf(req), req.params.id) });
    });

    router.patch('/:id', requireAuth, changeLimit, validate({ params: IdParams, body: PatchBody }), async (req: IdReq, res: Response) => {
        res.json({ connection: await updateConnection(drive(), await viewerOf(req), req.params.id, req.body as { label?: string; access?: 'read' | 'read_write' }) });
    });

    router.delete('/:id', requireAuth, changeLimit, validate({ params: IdParams, query: NoQuery }), async (req: IdReq, res: Response) => {
        res.json(await disconnect(drive(), await viewerOf(req), req.params.id));
    });

    router.get('/:id/items', requireAuth, readLimit, validate({ params: IdParams, query: ItemsQuery }), async (req: IdReq, res: Response) => {
        res.json(await listItems(drive(), await viewerOf(req), req.params.id, req.query as { parent?: string; page?: string }));
    });

    router.get('/:id/file', requireAuth, openLimit, validate({ params: IdParams, query: FileQuery }), async (req: IdReq, res: Response) => {
        const query = req.query as { item: string; download?: '0' | '1' };
        const opened = await openFile(drive(), await viewerOf(req), req.params.id, { item: query.item });
        await sendFile(req, res, opened, { connectionId: req.params.id, download: query.download === '1' });
    });

    router.post('/:id/working-copy', requireAuth, openLimit, validate({ params: IdParams, body: WorkingCopyBody }), async (req: IdReq, res: Response) => {
        const body = req.body as { item: string; create?: boolean };
        const copies = (deps.copies || realWorkingCopyDeps)();
        res.json({ workingCopy: await workingCopy({ ...copies, drive: drive() }, await viewerOf(req), req.params.id, { item: body.item, create: body.create === true }) });
    });

    mountPreview(router, { requireAuth, limit: openLimit, viewerOf, drive, preview: deps.preview || realDrivePreviewDeps });

    router.use(retryAfterOnError);
    router.use(operatorDetailOnError);
    return router;
}

type PreviewQueryShape = { item: string; part: 'pdf' | 'grid'; sheet?: string; rowsFrom?: number; rowsTo?: number };

interface PreviewMount {
    requireAuth: RequestHandler;
    limit: RequestHandler;
    viewerOf: (req: Request) => Promise<Viewer>;
    drive: () => DriveDeps;
    preview: NonNullable<DriveRouterDeps['preview']>;
}

/** GET /:id/preview: the Office file as the viewer shows it (see the header). */
function mountPreview(router: Router, m: PreviewMount): void {
    router.get('/:id/preview', m.requireAuth, m.limit, validate({ params: IdParams, query: PreviewQuery }), async (req: IdReq, res: Response) => {
        const viewer = await m.viewerOf(req);
        const query = req.query as unknown as PreviewQueryShape;
        const preview = m.preview();
        if (query.part === 'grid') {
            const locale = await (preview.localeOf ?? ((r: Request, id: string) => personLocale(r, id)))(req, viewer.userId);
            const answer = await driveGridPreview(m.drive(), preview, viewer, req.params.id, { item: query.item, sheet: query.sheet ?? null, ...gridRows(query), locale });
            if (answer.status === 'failed') throw new HttpError(422, 'grid_unreadable', answer.message);
            res.setHeader('Cache-Control', 'private, no-store');
            return void res.json(answer.grid);
        }
        const made = await drivePdfPreview(m.drive(), preview, viewer, req.params.id, query.item);
        if (made.status !== 'ready') return sendNotReady(res, made);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        // nosemgrep: ajinabraham.njsscan.xss.xss_node.express_xss -- a PDF sent with its own Content-Type, not HTML built from the request
        res.send(made.pdf);
    });
}

/** A drive that throttled: the Retry-After it asked for goes back to the client with the 503. */
export function retryAfterOnError(err: Error & { retryAfterSeconds?: number }, _req: Request, res: Response, next: NextFunction): void {
    if (err && typeof err.retryAfterSeconds === 'number' && !res.headersSent) res.setHeader('Retry-After', String(err.retryAfterSeconds));
    next(err);
}

/**
 * An address the server refused to call (driveAccess.mts drive_address_refused): the server's operator, who sets
 * NEXTCLOUD_ALLOW_PRIVATE_HOSTS, is told so (`operator: true`) and which host to list. Everyone else gets the code and the setting's name,
 * never an internal host.
 */
export function operatorDetailOnError(err: Error & { code?: string; details?: unknown; refusedHost?: string | null }, req: Request, _res: Response, next: NextFunction): void {
    const { isSuperAdmin } = nodeRequire('../auth/permissions.js') as { isSuperAdmin: (r: Request) => boolean };
    if (err && err.code === 'drive_address_refused' && isSuperAdmin(req)) {
        const base = err.details && typeof err.details === 'object' ? err.details : {};
        err.details = { ...base, operator: true, ...(err.refusedHost ? { host: err.refusedHost } : {}) };
    }
    next(err);
}

/**
 * Stream a checked file to the caller. The first chunk is pulled before any header goes out, so a file whose bytes
 * do not fit its type, or that is too large, is still a clean error response; past that point a failure ends the
 * connection (the size cap included), and the drive request is stopped when the caller goes away.
 */
async function sendFile(req: Request, res: Response, opened: Awaited<ReturnType<typeof openFile>>, opts: { connectionId: string; download: boolean }): Promise<void> {
    const it = opened.chunks[Symbol.asyncIterator]();
    const first = await it.next();
    res.setHeader('Content-Type', opened.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', contentDisposition(opened.name, { inline: !opts.download }));
    req.on('close', () => { if (!res.writableEnded) opened.abort(); });
    try {
        if (!first.done) res.write(first.value);
        for (let next = await it.next(); !next.done; next = await it.next()) {
            if (!res.write(next.value)) await once(res, 'drain');
        }
        res.end();
    } catch (err) {
        log.warn(`[Drive] a file stream of connection ${opts.connectionId} stopped: ${(err as { code?: string }).code || 'error'}`);
        opened.abort();
        res.destroy();
    }
}

export const driveConnectionsRouter: Router = makeDriveConnectionsRouter();
