/**
 * stores/studioAppCode/orgLibraries.mts: the code libraries of an organisation (the tables are in
 * ../ddl/studio-org-libraries-2026-12.js).
 *
 *   list / get / getByName      libraries of ONE organisation, by id or by import name
 *   create / saveFiles / remove the working copy of a library
 *   publish                     the working copy as an immutable release, named by the hash of its content
 *   listReleases / getRelease   the releases of a library
 *   releaseFiles                the files of the release a name and a hash name, for a build
 *
 * Every query holds the organisation the caller has ALREADY resolved from the session, so a library
 * or a release of another organisation is unreachable through any accessor. A release never changes:
 * publishing the same files again answers the release that exists.
 * Plain TypeScript that imports only node:crypto: the database arrives as `db`.
 */

import { createHash, randomUUID } from 'node:crypto';
import type { Queryable } from './codeStore.mts';

export interface LibraryRow {
    id: string; organizationId: string; name: string; title: string; files: Record<string, string>;
    createdBy: string | null; updatedBy: string | null; createdAt: string | null; updatedAt: string | null;
}
export interface LibraryReleaseRow {
    libraryId: string; releaseHash: string; version: number; files: Record<string, string>; note: string;
    createdBy: string | null; createdAt: string | null;
}
export type LibrarySummary = Omit<LibraryRow, 'files'> & { fileCount: number; latest: { version: number; releaseHash: string } | null };

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const parseFiles = (v: unknown): Record<string, string> => {
    const parsed = typeof v === 'string' ? JSON.parse(v) : v;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, string> : {};
};

/** The hash a release is named by: its files sorted by path, as JSON. */
export function releaseHashOf(files: Record<string, string>): string {
    const sorted = Object.keys(files).sort().map((p) => [p, files[p]]);
    return `sha256:${createHash('sha256').update(JSON.stringify(sorted)).digest('hex')}`;
}

function toLibrary(r: Record<string, unknown>): LibraryRow {
    return {
        id: String(r.id), organizationId: String(r.organization_id), name: String(r.name), title: String(r.title ?? ''), files: parseFiles(r.files),
        createdBy: str(r.created_by), updatedBy: str(r.updated_by), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
}

function toRelease(r: Record<string, unknown>): LibraryReleaseRow {
    return {
        libraryId: String(r.library_id), releaseHash: String(r.release_hash), version: Number(r.version), files: parseFiles(r.files),
        note: String(r.note ?? ''), createdBy: str(r.created_by), createdAt: iso(r.created_at),
    };
}

interface Ctx { db: Queryable; ready: () => Promise<unknown> }

async function list(c: Ctx, orgId: string): Promise<LibrarySummary[]> {
    await c.ready();
    const { rows } = await c.db.query(
        `SELECT l.*, (SELECT COUNT(*) FROM jsonb_object_keys(l.files)) AS file_count,
                (SELECT jsonb_build_object('version', r.version, 'hash', r.release_hash) FROM studio_org_library_releases r
                  WHERE r.library_id = l.id ORDER BY r.version DESC LIMIT 1) AS latest
           FROM studio_org_libraries l WHERE l.organization_id = $1 ORDER BY l.name`,
        [orgId],
    );
    return rows.map((r) => {
        const { files: _files, ...rest } = toLibrary(r);
        const latest = typeof r.latest === 'string' ? JSON.parse(r.latest) : r.latest;
        return { ...rest, fileCount: Number(r.file_count ?? 0), latest: latest ? { version: Number((latest as { version: unknown }).version), releaseHash: String((latest as { hash: unknown }).hash) } : null };
    });
}

async function get(c: Ctx, orgId: string, id: string): Promise<LibraryRow | null> {
    await c.ready();
    const { rows } = await c.db.query('SELECT * FROM studio_org_libraries WHERE organization_id = $1 AND id = $2', [orgId, id]);
    return rows[0] ? toLibrary(rows[0]) : null;
}

async function getByName(c: Ctx, orgId: string, name: string): Promise<LibraryRow | null> {
    await c.ready();
    const { rows } = await c.db.query('SELECT * FROM studio_org_libraries WHERE organization_id = $1 AND name = $2', [orgId, name]);
    return rows[0] ? toLibrary(rows[0]) : null;
}

async function count(c: Ctx, orgId: string): Promise<number> {
    await c.ready();
    const { rows } = await c.db.query('SELECT COUNT(*)::int AS n FROM studio_org_libraries WHERE organization_id = $1', [orgId]);
    return Number(rows[0]?.n ?? 0);
}

/** A new, empty library; null when the organisation already has one by that name. */
async function create(c: Ctx, input: { orgId: string; name: string; title: string; userId: string | null }): Promise<LibraryRow | null> {
    await c.ready();
    const { rows } = await c.db.query(
        `INSERT INTO studio_org_libraries (id, organization_id, name, title, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $5)
         ON CONFLICT (organization_id, name) DO NOTHING RETURNING *`,
        [`lib_${randomUUID().replace(/-/g, '')}`, input.orgId, input.name, input.title, input.userId],
    );
    return rows[0] ? toLibrary(rows[0]) : null;
}

/** Replace the working copy (and the title when given); null when the library is not the organisation's. */
async function saveFiles(c: Ctx, input: { orgId: string; id: string; files: Record<string, string>; title?: string; userId: string | null }): Promise<LibraryRow | null> {
    await c.ready();
    const { rows } = await c.db.query(
        `UPDATE studio_org_libraries SET files = $3::jsonb, title = COALESCE($4, title), updated_by = $5, updated_at = NOW()
          WHERE organization_id = $1 AND id = $2 RETURNING *`,
        [input.orgId, input.id, JSON.stringify(input.files), input.title ?? null, input.userId],
    );
    return rows[0] ? toLibrary(rows[0]) : null;
}

async function remove(c: Ctx, orgId: string, id: string): Promise<boolean> {
    await c.ready();
    const { rows } = await c.db.query('DELETE FROM studio_org_libraries WHERE organization_id = $1 AND id = $2 RETURNING id', [orgId, id]);
    return rows.length > 0;
}

async function releaseByHash(c: Ctx, libraryId: string, hash: string): Promise<LibraryReleaseRow | null> {
    const { rows } = await c.db.query('SELECT * FROM studio_org_library_releases WHERE library_id = $1 AND release_hash = $2', [libraryId, hash]);
    return rows[0] ? toRelease(rows[0]) : null;
}

const isUniqueViolation = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === '23505';

/** The working copy as a release; the release that exists when its files were published before. Null when the library is not the organisation's. */
async function publish(c: Ctx, input: { orgId: string; id: string; note: string; userId: string | null }): Promise<{ release: LibraryReleaseRow; created: boolean } | null> {
    const library = await get(c, input.orgId, input.id);
    if (!library) return null;
    const hash = releaseHashOf(library.files);
    const existing = await releaseByHash(c, library.id, hash);
    if (existing) return { release: existing, created: false };
    const sql = `INSERT INTO studio_org_library_releases (library_id, organization_id, release_hash, version, files, note, created_by)
                 SELECT $1, $2, $3, COALESCE(MAX(version), 0) + 1, $4::jsonb, $5, $6 FROM studio_org_library_releases WHERE library_id = $1
                 ON CONFLICT (library_id, release_hash) DO NOTHING RETURNING *`;
    const params = [library.id, input.orgId, hash, JSON.stringify(library.files), input.note, input.userId];
    let rows: Record<string, unknown>[];
    try {
        ({ rows } = await c.db.query(sql, params));
    } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        ({ rows } = await c.db.query(sql, params));
    }
    if (rows[0]) return { release: toRelease(rows[0]), created: true };
    const again = await releaseByHash(c, library.id, hash);
    return again ? { release: again, created: false } : null;
}

async function listReleases(c: Ctx, orgId: string, id: string): Promise<Array<Omit<LibraryReleaseRow, 'files'> & { fileCount: number }> | null> {
    const library = await get(c, orgId, id);
    if (!library) return null;
    const { rows } = await c.db.query(
        `SELECT r.*, (SELECT COUNT(*) FROM jsonb_object_keys(r.files)) AS file_count FROM studio_org_library_releases r
          WHERE r.library_id = $1 AND r.organization_id = $2 ORDER BY r.version DESC`,
        [library.id, orgId],
    );
    return rows.map((r) => { const { files: _files, ...rest } = toRelease(r); return { ...rest, fileCount: Number(r.file_count ?? 0) }; });
}

async function getRelease(c: Ctx, orgId: string, id: string, hash: string): Promise<LibraryReleaseRow | null> {
    const library = await get(c, orgId, id);
    return library ? releaseByHash(c, library.id, hash) : null;
}

/** The files of the release `hash` of the library called `name` in the organisation, or null. */
async function releaseFiles(c: Ctx, orgId: string, name: string, hash: string): Promise<{ version: number; files: Record<string, string> } | null> {
    await c.ready();
    const { rows } = await c.db.query(
        `SELECT r.version, r.files FROM studio_org_library_releases r JOIN studio_org_libraries l ON l.id = r.library_id
          WHERE l.organization_id = $1 AND r.organization_id = $1 AND l.name = $2 AND r.release_hash = $3`,
        [orgId, name, hash],
    );
    if (!rows[0]) return null;
    const files = parseFiles(rows[0].files);
    return releaseHashOf(files) === hash ? { version: Number(rows[0].version), files } : null;
}

export function makeOrgLibraryStore(db: Queryable, opts: { ready?: () => Promise<unknown> } = {}) {
    const c: Ctx = { db, ready: opts.ready ?? (async () => {}) };
    return {
        list: (orgId: string) => list(c, orgId),
        count: (orgId: string) => count(c, orgId),
        get: (orgId: string, id: string) => get(c, orgId, id),
        getByName: (orgId: string, name: string) => getByName(c, orgId, name),
        create: (input: Parameters<typeof create>[1]) => create(c, input),
        saveFiles: (input: Parameters<typeof saveFiles>[1]) => saveFiles(c, input),
        remove: (orgId: string, id: string) => remove(c, orgId, id),
        publish: (input: Parameters<typeof publish>[1]) => publish(c, input),
        listReleases: (orgId: string, id: string) => listReleases(c, orgId, id),
        getRelease: (orgId: string, id: string, hash: string) => getRelease(c, orgId, id, hash),
        releaseFiles: (orgId: string, name: string, hash: string) => releaseFiles(c, orgId, name, hash),
    };
}

export type OrgLibraryStore = ReturnType<typeof makeOrgLibraryStore>;
