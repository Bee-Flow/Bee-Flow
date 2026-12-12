/**
 * App Studio: the code libraries of an organisation, over HTTP. Mounted at /api/studio-apps (../studioApps.js)
 * before the routes of one app, so `libraries` is never read as an app id.
 *
 *   GET    /libraries                          the organisation's libraries: name, title, files, the latest release
 *   POST   /libraries                          { name, title? }   a new, empty library (201); 409 when the name is taken
 *   GET    /libraries/:libraryId               one library with its working files
 *   PUT    /libraries/:libraryId               { title?, files: [{ path, text }] }   replace the working files
 *   DELETE /libraries/:libraryId               remove it; 409 while an app of the organisation pins one of its releases
 *   GET    /libraries/:libraryId/releases      the releases, newest first (number, hash, note, when)
 *   POST   /libraries/:libraryId/releases      { note? }   release the working files; the release that exists when they were released before
 *   GET    /libraries/:libraryId/releases/:releaseHash   one release with its files
 *
 * Who may do what:
 *   - Everything is the caller's own organisation: it comes from the session, never from the request,
 *     and a library or release of another organisation answers the uniform 404.
 *   - Reading (list, one library, its releases) is for whoever uses the Studio in the organisation: the
 *     library's code is part of every app that pins it.
 *   - Changing (create, save, release, remove) is for whoever manages apps (requireManageApps).
 *   - While code components are off for the organisation a change answers 409 code_off; reading still works (nothing runs).
 * A release never changes; an app pins its hash (appStudio/code/orgLibraries.mts) and a new release
 * changes no app until its owner moves the pin and builds again. Changes are audited by name and
 * count, never by file.
 *
 * Limits (env, 0 = unlimited): STUDIO_APP_CODE_LIBRARY_BYTES, STUDIO_APP_CODE_LIBRARIES_PER_ORG.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { isLibraryName, libraryFilesFrom, librariesPerOrg } from '../../appStudio/code/orgLibraries.mts';
import type { OrgLibraryStore } from '../../stores/studioAppCode/orgLibraries.mts';

const nodeRequire = createRequire(import.meta.url);

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { z, worded } = nodeRequire('../../core/http/schemaParts.js') as { z: typeof import('zod').z; worded: (text: string) => import('zod').ZodString };
const { HttpError } = nodeRequire('../../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

const NAME_TEXT = 'name is lower-case letters, digits and "-", starting with a letter, 2 to 40 characters, such as finance.';
const LIBRARY_TEXT = 'libraryId is the id of a library of your organisation.';
const HASH_TEXT = 'The release is named by the 64 hexadecimal characters of its hash.';
const FILES_TEXT = 'files is a list of { path, text }, one per file of the library.';
const isHex64 = (s: string): boolean => s.length === 64 && [...s].every((ch) => (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'));
const libraryId = worded(LIBRARY_TEXT).min(1, LIBRARY_TEXT).max(80, LIBRARY_TEXT);
const NoQuery = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({}).strict());
const NoBody = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({}).strict());
const LibraryParams = z.object({ libraryId }).strict();
const ReleaseParams = z.object({ libraryId, releaseHash: worded(HASH_TEXT).refine(isHex64, HASH_TEXT) }).strict();
const CreateBody = z.object({
    name: worded(NAME_TEXT).refine(isLibraryName, NAME_TEXT),
    title: z.string({ error: () => 'title is a short text.' }).max(120, 'title is at most 120 characters.').optional(),
}).strict();
const FileEntry = z.object({ path: z.string({ error: () => FILES_TEXT }).max(200, FILES_TEXT), text: z.string({ error: () => FILES_TEXT }) }).strict();
const SaveBody = z.object({
    title: z.string({ error: () => 'title is a short text.' }).max(120, 'title is at most 120 characters.').optional(),
    files: z.array(FileEntry, { error: () => FILES_TEXT }).max(500, 'A library has at most 500 files.'),
}).strict();
const ReleaseBody = z.object({ note: z.string({ error: () => 'note is a short text.' }).max(300, 'note is at most 300 characters.').optional() }).strict();

export interface LibraryRouteDeps {
    requireAuth?: RequestHandler;
    requireManageApps?: RequestHandler;
    store?: () => OrgLibraryStore;
    /** The organisation of the signed-in person, from the session. */
    orgOf?: (req: Request) => Promise<string | null>;
    /** The sentence code components being off gives, or null (the switch of codePolicy.mts). */
    refusal?: (orgId: string | null) => Promise<string | null>;
    /** Whether an app of the organisation pins `name` (any release). */
    pinnedBy?: (orgId: string, name: string) => Promise<number>;
    audit?: (e: { orgId: string; actorId: string | null; name: string; change: 'created' | 'saved' | 'released' | 'removed'; version?: number | null; files?: number | null }) => Promise<void>;
}

const userIdOf = (req: Request): string | null => (req.session as unknown as { user?: { id?: string } } | undefined)?.user?.id || null;

/** How many apps of the organisation hold a pin on the library, in the draft or in the published definition. */
async function pinnedByDefault(orgId: string, name: string): Promise<number> {
    const { pool } = nodeRequire('../../db.js') as { pool: { query: (sql: string, params: unknown[]) => Promise<{ rows: Array<{ n: number }> }> } };
    const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM studio_apps WHERE organization_id = $1 AND twin_of IS NULL
            AND (definition->'code'->'libraries' ? $2 OR published_definition->'code'->'libraries' ? $2)`,
        [orgId, name],
    );
    return Number(rows[0]?.n ?? 0);
}

interface Parts {
    requireAuth: RequestHandler;
    requireManageApps: RequestHandler;
    store: () => OrgLibraryStore;
    orgFor: (req: Request, change?: boolean) => Promise<string>;
    pinnedBy: (orgId: string, name: string) => Promise<number>;
    audit: NonNullable<LibraryRouteDeps['audit']>;
}

const missing = (): Error => new HttpError(404, 'not_found', 'Library not found');
const noStore = (res: Response): void => { res.set('Cache-Control', 'no-store'); };
const filesOf = (files: Record<string, string>): Array<{ path: string; text: string }> => Object.keys(files).sort().map((path) => ({ path, text: files[path] }));

/** The gates, the store and the organisation of the caller: each injected or the server's own. */
function partsOf(deps: LibraryRouteDeps): Parts {
    const requireAuth: RequestHandler = deps.requireAuth || (nodeRequire('../../auth/permissions.js') as { requireAuth: RequestHandler }).requireAuth;
    const requireManageApps: RequestHandler = deps.requireManageApps || (nodeRequire('./access.js') as { requireManageApps: RequestHandler }).requireManageApps;
    const store = deps.store || ((): OrgLibraryStore => (nodeRequire('../../stores/studioAppCode/index.mts') as { orgLibraryStore: () => OrgLibraryStore }).orgLibraryStore());
    const orgOf = deps.orgOf || (async (req: Request): Promise<string | null> => {
        const id = userIdOf(req);
        return id ? (nodeRequire('./access.js') as { resolveOwnerOrgId: (u: string) => Promise<string | null> }).resolveOwnerOrgId(id) : null;
    });
    const refusal = deps.refusal || ((orgId: string | null) => (nodeRequire('../../appStudio/codePolicy.mts') as typeof import('../../appStudio/codePolicy.mts')).codeComponentsRefusal(orgId));
    /** The caller's organisation. A change needs code components on there: the 409 of the switch otherwise (reading does not, nothing runs). */
    const orgFor = async (req: Request, change = false): Promise<string> => {
        const orgId = await orgOf(req);
        if (!orgId) throw new HttpError(409, 'no_organisation', 'Code libraries belong to an organisation, and you are not in one.');
        const off = change ? await refusal(orgId) : null;
        if (off) throw new HttpError(409, 'code_off', off);
        return orgId;
    };
    const audit = deps.audit || ((e) => (nodeRequire('../../appStudio/publicationAudit.js') as { auditLibrary: (x: typeof e) => Promise<void> }).auditLibrary(e));
    return { requireAuth, requireManageApps, store, orgFor, pinnedBy: deps.pinnedBy || pinnedByDefault, audit };
}

/** The reads: for whoever uses the Studio in the organisation. */
function readRoutes(router: Router, p: Parts): void {
    const { requireAuth, store, orgFor } = p;
    router.get('/libraries', requireAuth, validate({ query: NoQuery }), async (req: Request, res: Response) => {
        const orgId = await orgFor(req);
        noStore(res);
        res.json({ libraries: await store().list(orgId) });
    });

    router.get('/libraries/:libraryId', requireAuth, validate({ params: LibraryParams, query: NoQuery }), async (req: Request, res: Response) => {
        const orgId = await orgFor(req);
        const library = await store().get(orgId, String(req.params.libraryId));
        if (!library) throw missing();
        noStore(res);
        res.json({ library: { ...library, files: filesOf(library.files) } });
    });

    router.get('/libraries/:libraryId/releases', requireAuth, validate({ params: LibraryParams, query: NoQuery }), async (req: Request, res: Response) => {
        const orgId = await orgFor(req);
        const releases = await store().listReleases(orgId, String(req.params.libraryId));
        if (!releases) throw missing();
        noStore(res);
        res.json({ releases });
    });

    router.get('/libraries/:libraryId/releases/:releaseHash', requireAuth, validate({ params: ReleaseParams, query: NoQuery }), async (req: Request, res: Response) => {
        const orgId = await orgFor(req);
        const release = await store().getRelease(orgId, String(req.params.libraryId), `sha256:${String(req.params.releaseHash)}`);
        if (!release) throw missing();
        noStore(res);
        res.json({ release: { ...release, files: filesOf(release.files) } });
    });
}

/** The changes: for whoever manages apps, and only while code components are on. */
function writeRoutes(router: Router, p: Parts): void {
    const { requireAuth, requireManageApps, store, orgFor, pinnedBy, audit } = p;
    router.post('/libraries', requireAuth, requireManageApps, validate({ query: NoQuery, body: CreateBody }), async (req: Request, res: Response) => {
        const orgId = await orgFor(req, true);
        const body = req.body as { name: string; title?: string };
        const cap = librariesPerOrg();
        if (cap > 0 && (await store().count(orgId)) >= cap) throw new HttpError(409, 'too_many_libraries', `An organisation keeps at most ${cap} libraries (STUDIO_APP_CODE_LIBRARIES_PER_ORG).`);
        const created = await store().create({ orgId, name: body.name, title: body.title ?? '', userId: userIdOf(req) });
        if (!created) throw new HttpError(409, 'library_exists', `The organisation already has a library called ${body.name}.`);
        await audit({ orgId, actorId: userIdOf(req), name: created.name, change: 'created' });
        noStore(res);
        res.status(201).json({ library: created });
    });

    router.put('/libraries/:libraryId', requireAuth, requireManageApps, validate({ params: LibraryParams, query: NoQuery, body: SaveBody }), async (req: Request, res: Response) => {
        const orgId = await orgFor(req, true);
        const body = req.body as { title?: string; files: Array<{ path: string; text: string }> };
        const parsed = libraryFilesFrom(body.files);
        if ('error' in parsed) throw new HttpError(422, 'library_file_invalid', parsed.error);
        const saved = await store().saveFiles({ orgId, id: String(req.params.libraryId), files: parsed.files, title: body.title, userId: userIdOf(req) });
        if (!saved) throw missing();
        await audit({ orgId, actorId: userIdOf(req), name: saved.name, change: 'saved', files: Object.keys(parsed.files).length });
        noStore(res);
        res.json({ library: { ...saved, files: filesOf(saved.files) } });
    });

    router.delete('/libraries/:libraryId', requireAuth, requireManageApps, validate({ params: LibraryParams, query: NoQuery, body: NoBody }), async (req: Request, res: Response) => {
        const orgId = await orgFor(req, true);
        const library = await store().get(orgId, String(req.params.libraryId));
        if (!library) throw missing();
        const apps = await pinnedBy(orgId, library.name);
        if (apps > 0) throw new HttpError(409, 'library_in_use', `${apps} app(s) of the organisation still use ${library.name}; remove it from their code first.`, { apps });
        await store().remove(orgId, library.id);
        await audit({ orgId, actorId: userIdOf(req), name: library.name, change: 'removed' });
        noStore(res);
        res.json({ removed: true });
    });

    router.post('/libraries/:libraryId/releases', requireAuth, requireManageApps, validate({ params: LibraryParams, query: NoQuery, body: ReleaseBody }), async (req: Request, res: Response) => {
        const orgId = await orgFor(req, true);
        const library = await store().get(orgId, String(req.params.libraryId));
        if (!library) throw missing();
        if (!Object.keys(library.files).length) throw new HttpError(422, 'library_empty', 'A library without files cannot be released.');
        const out = await store().publish({ orgId, id: library.id, note: (req.body as { note?: string }).note ?? '', userId: userIdOf(req) });
        if (!out) throw missing();
        if (out.created) await audit({ orgId, actorId: userIdOf(req), name: library.name, change: 'released', version: out.release.version, files: Object.keys(out.release.files).length });
        const { files: _files, ...release } = out.release;
        noStore(res);
        res.status(out.created ? 201 : 200).json({ release, created: out.created });
    });
}

export function makeLibrariesRouter(deps: LibraryRouteDeps = {}): Router {
    const router = express.Router();
    const parts = partsOf(deps);
    readRoutes(router, parts);
    writeRoutes(router, parts);
    return router;
}
