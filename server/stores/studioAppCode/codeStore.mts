/**
 * stores/studioAppCode/codeStore.mts: the code of an app (the tables are in ../ddl/studio-app-code-2026-12.js).
 *
 *   listFiles / readFile        the working tree, file by file
 *   writeFile / deleteFile      compare and set per file: `expectedVersion` undefined writes
 *                               whatever is there, 0 only creates, n only replaces version n
 *   totalBytes                  what the working tree holds (the STUDIO_APP_CODE_BYTES budget)
 *   snapshotTree / getTree      the working tree as an immutable tree, by its hash
 *   restoreTree                 make the working tree equal to a stored tree
 *   saveBuild / getBuild        one build of a tree; an identical build id is stored once
 *   greenBuildOf                the green build whose bundle is a given artifact, if any
 *   putBlob / getBlob           content-addressed bytes (texts, bundles)
 *   prune                       drop builds and trees nobody keeps, then unreferenced blobs
 *   liveCode                    what the watch after going live needs: the published build, the
 *                               labels of its components, the build the replaced version pinned
 *
 * Every query is keyed by the app id the caller has ALREADY authorised; nothing of another app
 * is reachable through any accessor. Plain TypeScript that imports only node:crypto: the database
 * arrives as `db`, the init as `ready`.
 */

import { asBuffer, readTreeTexts, replaceFiles, sha256Of, treeHashOf, type TreeEntry } from './treeContent.mts';
export { sha256Of, treeHashOf, type TreeEntry };

export interface Queryable {
    withTransaction?<T>(fn: (client: Queryable) => Promise<T>): Promise<T>;
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export type FileOrigin = 'person' | 'ai' | 'import';
export interface CodeFile { path: string; sha256: string; fileVersion: number; size: number; updatedBy: string | null; origin: FileOrigin; updatedAt: string | null }
export type BuildStatus = 'ok' | 'failed';
export interface BuildRow {
    buildId: string; treeHash: string; status: BuildStatus; diagnostics: unknown[];
    artifacts: Record<string, string>; sourcemaps: Record<string, string>; imports: Record<string, string[]>;
    /** The releases of the organisation's libraries the build was made with, { name: release hash }. */
    libraries: Record<string, string>;
    toolchain: string; createdBy: string | null; createdAt: string | null;
}
export interface WriteInput { orgId: string | null; appId: string; path: string; text: string; expectedVersion?: number; userId: string | null; origin: FileOrigin }
export type WriteOutcome =
    | { ok: true; fileVersion: number; sha256: string; changed: boolean }
    | { ok: false; conflict: true; current: number | null };

const ORIGINS: readonly FileOrigin[] = Object.freeze(['person', 'ai', 'import']);
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const json = <T,>(v: unknown, fallback: T): T => {
    const parsed = typeof v === 'string' ? JSON.parse(v) : v;
    return (parsed ?? fallback) as T;
};

function toFile(row: Record<string, unknown>): CodeFile {
    return {
        path: String(row.path), sha256: String(row.sha256), fileVersion: Number(row.file_version), size: Number(row.size ?? 0),
        updatedBy: typeof row.updated_by === 'string' ? row.updated_by : null,
        origin: ORIGINS.includes(row.origin as FileOrigin) ? row.origin as FileOrigin : 'person', updatedAt: iso(row.updated_at),
    };
}

function toBuild(row: Record<string, unknown>): BuildRow {
    return {
        buildId: String(row.build_id), treeHash: String(row.tree_hash), status: row.status === 'ok' ? 'ok' : 'failed',
        diagnostics: json(row.diagnostics, []), artifacts: json(row.artifacts, {}), sourcemaps: json(row.sourcemaps, {}),
        imports: json(row.imports, {}), libraries: json(row.libraries, {}), toolchain: String(row.toolchain), createdBy: typeof row.created_by === 'string' ? row.created_by : null,
        createdAt: iso(row.created_at),
    };
}

interface Ctx { db: Queryable; ready: () => Promise<unknown> }

/** Definition saves, file edits, restores and retention all lock the same app first. */
async function withProjectLock<T>(c: Ctx, appId: string, work: (locked: Ctx) => Promise<T>): Promise<T> {
    await c.ready();
    if (!c.db.withTransaction) return work(c);
    return c.db.withTransaction(async db => {
        await db.query('SELECT id FROM studio_apps WHERE id = $1 FOR UPDATE', [appId]);
        return work({ db, ready: async () => {} });
    });
}

async function putBlob(c: Ctx, orgId: string | null, appId: string, content: Buffer | string): Promise<string> {
    await c.ready();
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const sha = sha256Of(bytes);
    await c.db.query(
        `INSERT INTO studio_app_code_blobs (organization_id, app_id, sha256, content, size) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (app_id, sha256) DO UPDATE SET content = EXCLUDED.content, size = EXCLUDED.size, created_at = NOW()
         WHERE studio_app_code_blobs.content IS DISTINCT FROM EXCLUDED.content
            OR studio_app_code_blobs.created_at < NOW() - INTERVAL '15 minutes'`,
        [orgId, appId, sha, bytes, bytes.length],
    );
    return sha;
}

async function getBlob(c: Ctx, appId: string, sha: string): Promise<Buffer | null> {
    await c.ready();
    const { rows } = await c.db.query('SELECT content FROM studio_app_code_blobs WHERE app_id = $1 AND sha256 = $2', [appId, sha]);
    return rows[0] ? asBuffer(rows[0].content) : null;
}

async function listFiles(c: Ctx, appId: string): Promise<CodeFile[]> {
    await c.ready();
    const { rows } = await c.db.query(
        `SELECT f.*, b.size FROM studio_app_code_files f
           LEFT JOIN studio_app_code_blobs b ON b.app_id = f.app_id AND b.sha256 = f.sha256
          WHERE f.app_id = $1 ORDER BY f.path`,
        [appId],
    );
    return rows.map(toFile);
}

async function readFile(c: Ctx, appId: string, path: string): Promise<(CodeFile & { text: string }) | null> {
    await c.ready();
    const { rows } = await c.db.query(
        `SELECT f.*, b.size, b.content FROM studio_app_code_files f
           JOIN studio_app_code_blobs b ON b.app_id = f.app_id AND b.sha256 = f.sha256
          WHERE f.app_id = $1 AND f.path = $2`,
        [appId, path],
    );
    return rows[0] ? { ...toFile(rows[0]), text: asBuffer(rows[0].content).toString('utf8') } : null;
}

async function totalBytes(c: Ctx, appId: string): Promise<number> {
    await c.ready();
    const { rows } = await c.db.query(
        `SELECT COALESCE(SUM(b.size), 0)::bigint AS total FROM studio_app_code_files f
           JOIN studio_app_code_blobs b ON b.app_id = f.app_id AND b.sha256 = f.sha256 WHERE f.app_id = $1`,
        [appId],
    );
    return Number(rows[0]?.total ?? 0);
}

async function currentVersion(c: Ctx, appId: string, path: string): Promise<number | null> {
    const { rows } = await c.db.query('SELECT file_version FROM studio_app_code_files WHERE app_id = $1 AND path = $2', [appId, path]);
    return rows[0] ? Number(rows[0].file_version) : null;
}

/** Write one file. A conflict changes nothing and says which version is there now. */
async function writeFile(c: Ctx, input: WriteInput): Promise<WriteOutcome> {
    const sha = await putBlob(c, input.orgId, input.appId, input.text);
    const { appId, path, expectedVersion, userId, origin } = input;
    const bump = 'file_version = CASE WHEN studio_app_code_files.sha256 = $3 THEN studio_app_code_files.file_version ELSE studio_app_code_files.file_version + 1 END';
    let rows: Record<string, unknown>[];
    if (expectedVersion === undefined) {
        ({ rows } = await c.db.query(
            `INSERT INTO studio_app_code_files (app_id, path, sha256, updated_by, origin) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (app_id, path) DO UPDATE SET ${bump}, sha256 = $3, updated_by = $4, origin = $5, updated_at = NOW()
             RETURNING file_version`,
            [appId, path, sha, userId, origin],
        ));
    } else if (expectedVersion === 0) {
        ({ rows } = await c.db.query(
            `INSERT INTO studio_app_code_files (app_id, path, sha256, updated_by, origin) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (app_id, path) DO NOTHING RETURNING file_version`,
            [appId, path, sha, userId, origin],
        ));
    } else {
        ({ rows } = await c.db.query(
            `UPDATE studio_app_code_files SET ${bump}, sha256 = $3, updated_by = $4, origin = $5, updated_at = NOW()
              WHERE app_id = $1 AND path = $2 AND file_version = $6 RETURNING file_version`,
            [appId, path, sha, userId, origin, expectedVersion],
        ));
    }
    if (!rows[0]) return { ok: false, conflict: true, current: await currentVersion(c, appId, path) };
    const fileVersion = Number(rows[0].file_version);
    return { ok: true, fileVersion, sha256: sha, changed: expectedVersion === undefined || fileVersion !== expectedVersion };
}

async function deleteFile(c: Ctx, appId: string, path: string, expectedVersion?: number): Promise<{ ok: boolean; current: number | null }> {
    await c.ready();
    const { rows } = await c.db.query(
        `DELETE FROM studio_app_code_files WHERE app_id = $1 AND path = $2 AND ($3::int IS NULL OR file_version = $3::int) RETURNING path`,
        [appId, path, expectedVersion ?? null],
    );
    return { ok: rows.length > 0, current: rows.length ? null : await currentVersion(c, appId, path) };
}

/** The working tree as a stored tree; an identical tree is stored once. */
async function snapshotTree(c: Ctx, appId: string): Promise<{ treeHash: string; entries: TreeEntry[] }> {
    const files = await listFiles(c, appId);
    const entries = files.map((f) => ({ path: f.path, sha256: f.sha256 }));
    return snapshotVariant(c, appId, entries);
}

/** Save a private candidate for compilation, leaving both draft and working files alone. */
async function snapshotVariant(c: Ctx, appId: string, entries: TreeEntry[]) {
    await c.ready();
    const treeHash = treeHashOf(entries);
    await c.db.query(
        `INSERT INTO studio_app_code_trees (app_id, tree_hash, entries) VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (app_id, tree_hash) DO UPDATE SET entries = EXCLUDED.entries, created_at = NOW()
         WHERE studio_app_code_trees.created_at < NOW() - INTERVAL '15 minutes'
            OR studio_app_code_trees.entries IS DISTINCT FROM EXCLUDED.entries`,
        [appId, treeHash, JSON.stringify(entries)],
    );
    return { treeHash, entries };
}

async function getTree(c: Ctx, appId: string, treeHash: string): Promise<TreeEntry[] | null> {
    await c.ready();
    const { rows } = await c.db.query('SELECT entries FROM studio_app_code_trees WHERE app_id = $1 AND tree_hash = $2', [appId, treeHash]);
    return rows[0] ? json<TreeEntry[]>(rows[0].entries, []) : null;
}

/** Make the working tree equal to a stored tree (a version restore). False when the tree is gone. */
async function restoreTree(c: Ctx, appId: string, treeHash: string, userId: string | null): Promise<boolean> {
    const entries = await getTree(c, appId, treeHash);
    if (!entries || !await readTreeTexts(c.db, appId, treeHash, entries)) return false;
    await replaceFiles(c.db, { appId, userId, origin: 'person' }, await listFiles(c, appId), entries);
    return true;
}

/** What a build is saved with: the libraries are left out by a caller that has none. */
export type BuildInput = Omit<BuildRow, 'createdAt' | 'libraries'> & { libraries?: Record<string, string> };

async function saveBuild(c: Ctx, appId: string, b: BuildInput): Promise<boolean> {
    await c.ready();
    const result = await c.db.query(
        `INSERT INTO studio_app_code_builds (app_id, build_id, tree_hash, status, diagnostics, artifacts, sourcemaps, imports, libraries, toolchain, created_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11)
         ON CONFLICT (app_id, build_id) DO UPDATE SET status = EXCLUDED.status, diagnostics = EXCLUDED.diagnostics, artifacts = EXCLUDED.artifacts,
             sourcemaps = EXCLUDED.sourcemaps, imports = EXCLUDED.imports, libraries = EXCLUDED.libraries, created_at = NOW()
         WHERE studio_app_code_builds.status <> 'ok' OR (
             EXCLUDED.status = 'ok' AND studio_app_code_builds.artifacts->>'bundle' IS NOT DISTINCT FROM EXCLUDED.artifacts->>'bundle'
         ) RETURNING build_id`,
        [appId, b.buildId, b.treeHash, b.status, JSON.stringify(b.diagnostics), JSON.stringify(b.artifacts), JSON.stringify(b.sourcemaps), JSON.stringify(b.imports), JSON.stringify(b.libraries ?? {}), b.toolchain, b.createdBy],
    );
    return result.rows.length > 0;
}

async function getBuild(c: Ctx, appId: string, buildId: string): Promise<BuildRow | null> {
    await c.ready();
    const { rows } = await c.db.query('SELECT * FROM studio_app_code_builds WHERE app_id = $1 AND build_id = $2', [appId, buildId]);
    return rows[0] ? toBuild(rows[0]) : null;
}

/** The id of a green build of the app whose bundle is `sha`, or null (an artifact no green build has). */
async function greenBuildOf(c: Ctx, appId: string, sha: string): Promise<string | null> {
    await c.ready();
    const { rows } = await c.db.query(
        "SELECT build_id FROM studio_app_code_builds WHERE app_id = $1 AND status = 'ok' AND artifacts->>'bundle' = $2 LIMIT 1",
        [appId, sha],
    );
    return rows[0] && typeof rows[0].build_id === 'string' ? rows[0].build_id : null;
}

type KeepRefs = { builds: string[]; trees: string[]; history?: boolean; grace?: boolean };

/** The editor has fifty undo entries. Keep a window for concurrent compilations too:
 * another request may be writing blobs, with the corresponding tree still to follow. */
async function recentBuilds(c: Ctx, appId: string): Promise<string[]> {
    const { rows } = await c.db.query(
        `SELECT build_id FROM (
            SELECT build_id, status, row_number() OVER (PARTITION BY status ORDER BY created_at DESC, build_id) AS n
            FROM studio_app_code_builds WHERE app_id = $1
         ) recent WHERE n <= CASE WHEN status = 'ok' THEN 51 ELSE 5 END`, [appId],
    );
    return rows.map(r => String(r.build_id));
}

/** Refresh every pin after taking the app lock. A stale list must never delete a publication. */
async function prune(c: Ctx, appId: string, keep: KeepRefs) {
    return withProjectLock(c, appId, async locked => {
        const refs = await pinnedRefs(locked, appId);
        return deleteOrphans(locked.db, appId, {
            builds: [...keep.builds, ...refs.builds, ...(keep.history ? await recentBuilds(locked, appId) : [])],
            trees: [...keep.trees, ...refs.trees], grace: keep.grace || keep.history,
        });
    });
}

/** Only called inside the project transaction or with a caller-provided client. */
async function deleteOrphans(client: Queryable, appId: string, keep: KeepRefs) {
    const builds = await client.query(
        `DELETE FROM studio_app_code_builds WHERE app_id = $1 AND NOT (build_id = ANY($2::text[]))
            AND (NOT $3::boolean OR created_at < NOW() - INTERVAL '15 minutes') RETURNING build_id`, [appId, keep.builds, !!keep.grace]);
    const trees = await client.query(
        `DELETE FROM studio_app_code_trees t WHERE t.app_id = $1 AND NOT (t.tree_hash = ANY($2::text[]))
            AND (NOT $3::boolean OR t.created_at < NOW() - INTERVAL '15 minutes')
            AND NOT EXISTS (SELECT 1 FROM studio_app_code_builds b WHERE b.app_id = t.app_id AND b.tree_hash = t.tree_hash)
         RETURNING tree_hash`,
        [appId, keep.trees, !!keep.grace],
    );
    const blobs = await client.query(
        `DELETE FROM studio_app_code_blobs x WHERE x.app_id = $1
            AND (NOT $2::boolean OR x.created_at < NOW() - INTERVAL '15 minutes')
            AND NOT EXISTS (SELECT 1 FROM studio_app_code_files f WHERE f.app_id = x.app_id AND f.sha256 = x.sha256)
            AND NOT EXISTS (SELECT 1 FROM studio_app_code_trees t, jsonb_array_elements(t.entries) e
                             WHERE t.app_id = x.app_id AND e->>'sha256' = x.sha256)
            AND NOT EXISTS (SELECT 1 FROM studio_app_code_builds b
                             WHERE b.app_id = x.app_id AND (x.sha256 IN (SELECT value FROM jsonb_each_text(b.artifacts))
                                                         OR x.sha256 IN (SELECT value FROM jsonb_each_text(b.sourcemaps))))
         RETURNING sha256`,
        [appId, !!keep.grace],
    );
    return { builds: builds.rows.length, trees: trees.rows.length, blobs: blobs.rows.length };
}

/** A read error must cancel cleanup, including errors reading checkpoints. */
async function pinnedRefs(c: Ctx, appId: string): Promise<{ builds: string[]; trees: string[] }> {
    await c.ready();
    const { rows } = await c.db.query(
        `SELECT pin->>'build' AS build, pin->>'tree' AS tree FROM (
             SELECT definition->'code' AS pin FROM studio_apps WHERE id = $1
             UNION ALL SELECT published_definition->'code' FROM studio_apps WHERE id = $1
             UNION ALL SELECT definition->'code' FROM studio_app_versions WHERE app_id = $1
         ) refs WHERE pin IS NOT NULL`, [appId],
    );
    const keys = (key: string) => [...new Set(rows.flatMap(r => typeof r[key] === 'string' && r[key] ? [r[key]] : []))];
    return { builds: keys('build'), trees: keys('tree') };
}

/** The published code of an app and the build of the version it replaced (undefined: that version is not kept). */
export interface LiveCode { build: string | null; components: Record<string, string>; previousBuild: string | null | undefined }

/** The published code of the app and what publication `previousVersion` pinned; null when the app is not published. */
async function liveCode(c: Ctx, appId: string, previousVersion: number): Promise<LiveCode | null> {
    await c.ready();
    const { rows } = await c.db.query(
        `SELECT a.is_published, a.published_definition->'code'->>'build' AS build, a.published_definition->'codeComponents' AS components,
                (SELECT jsonb_build_object('build', v.definition->'code'->>'build') FROM studio_app_versions v
                  WHERE v.app_id = a.id AND v.lane = 'published' AND v.published_version = $2
                  ORDER BY v.created_at DESC LIMIT 1) AS previous
           FROM studio_apps a WHERE a.id = $1`,
        [appId, previousVersion],
    );
    const r = rows[0];
    if (!r || r.is_published !== true) return null;
    const decls = json<Record<string, unknown> | null>(r.components, null);
    const components: Record<string, string> = {};
    for (const [name, d] of Object.entries(decls && typeof decls === 'object' ? decls : {})) {
        const label = d && typeof d === 'object' ? (d as { label?: unknown }).label : null;
        components[name] = typeof label === 'string' && label ? label : name;
    }
    const previous = json<{ build?: unknown } | null>(r.previous, null);
    return {
        build: typeof r.build === 'string' ? r.build : null, components,
        previousBuild: previous ? (typeof previous.build === 'string' ? previous.build : null) : undefined,
    };
}

export function makeCodeStore(db: Queryable, opts: { ready?: () => Promise<unknown> } = {}) {
    const c: Ctx = { db, ready: opts.ready ?? (async () => {}) };
    return {
        putBlob: (orgId: string | null, appId: string, content: Buffer | string) => putBlob(c, orgId, appId, content),
        getBlob: (appId: string, sha: string) => getBlob(c, appId, sha),
        listFiles: (appId: string) => listFiles(c, appId),
        readFile: (appId: string, path: string) => readFile(c, appId, path),
        totalBytes: (appId: string) => totalBytes(c, appId),
        writeFile: (input: WriteInput) => withProjectLock(c, input.appId, locked => writeFile(locked, input)),
        deleteFile: (appId: string, path: string, expectedVersion?: number) => withProjectLock(c, appId, locked => deleteFile(locked, appId, path, expectedVersion)),
        snapshotVariant: (appId: string, entries: TreeEntry[]) => snapshotVariant(c, appId, entries),
        snapshotTree: (appId: string) => withProjectLock(c, appId, locked => snapshotTree(locked, appId)),
        getTree: (appId: string, treeHash: string) => getTree(c, appId, treeHash),
        treeTexts: async (appId: string, treeHash: string) => readTreeTexts(c.db, appId, treeHash, await getTree(c, appId, treeHash)),
        restoreTree: (appId: string, treeHash: string, userId: string | null) => withProjectLock(c, appId, locked => restoreTree(locked, appId, treeHash, userId)),
        saveBuild: (appId: string, b: BuildInput) => saveBuild(c, appId, b),
        getBuild: (appId: string, buildId: string) => getBuild(c, appId, buildId),
        greenBuildOf: (appId: string, sha: string) => greenBuildOf(c, appId, sha),
        prune: (appId: string, keep: KeepRefs) => prune(c, appId, keep),
        pinnedRefs: (appId: string) => pinnedRefs(c, appId),
        liveCode: (appId: string, previousVersion: number) => liveCode(c, appId, previousVersion),
    };
}

export type CodeStore = ReturnType<typeof makeCodeStore>;
