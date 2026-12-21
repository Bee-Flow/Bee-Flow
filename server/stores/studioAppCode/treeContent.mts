/** The bytes and identities of immutable Studio trees, scoped to a single app. */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { BuildRow, CodeFile, CodeStore, FileOrigin, Queryable } from './codeStore.mts';

export interface TreeEntry { path: string; sha256: string }

export function sha256Of(data: string | Buffer): string {
    return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

/** The hash of a tree: its entries sorted by path, as JSON. */
export function treeHashOf(entries: TreeEntry[]): string {
    const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((e) => [e.path, e.sha256]);
    return sha256Of(JSON.stringify(sorted));
}

export const asBuffer = (v: unknown): Buffer => (Buffer.isBuffer(v) ? v : v instanceof Uint8Array ? Buffer.from(v) : Buffer.from(String(v ?? '')));

/** The texts of a stored tree, path -> text; null when the tree or one of its blobs is gone. */
export async function readTreeTexts(db: Queryable, appId: string, treeHash: string, entries: TreeEntry[] | null): Promise<Record<string, string> | null> {
    if (!entries || treeHashOf(entries) !== treeHash) return null;
    // One scoped lookup, including shared content only once, even for hundreds of modules.
    const hashes = [...new Set(entries.map((entry) => entry.sha256))];
    const { rows } = await db.query(
        'SELECT sha256, content FROM studio_app_code_blobs WHERE app_id = $1 AND sha256 = ANY($2::text[])',
        [appId, hashes],
    );
    const blobs = new Map(rows.map((row) => [String(row.sha256), asBuffer(row.content)]));
    const out: Record<string, string> = {};
    for (const e of entries) {
        const blob = blobs.get(e.sha256);
        if (!blob || sha256Of(blob) !== e.sha256) return null;
        out[e.path] = blob.toString('utf8');
    }
    return out;
}

export type Revision = { appId: string; userId: string | null; origin: FileOrigin };
/** Replace the working tree under its app lock. Unchanged files keep their versions. */
export async function replaceFiles(db: Queryable, { appId, userId, origin }: Revision, before: CodeFile[], entries: TreeEntry[]) {
    const existing = new Map(before.map(f => [f.path, f.sha256]));
    const changed = entries.filter(e => existing.get(e.path) !== e.sha256);
    await db.query('DELETE FROM studio_app_code_files WHERE app_id = $1 AND NOT (path = ANY($2::text[]))', [appId, entries.map(e => e.path)]);
    if (!changed.length) return;
    await db.query(
        `INSERT INTO studio_app_code_files (app_id, path, sha256, updated_by, origin)
         SELECT $1, f.path, f.sha256, $3, $4 FROM jsonb_to_recordset($2::jsonb) AS f(path text, sha256 text)
         ON CONFLICT (app_id, path) DO UPDATE SET file_version = studio_app_code_files.file_version + 1,
             sha256 = EXCLUDED.sha256, updated_by = EXCLUDED.updated_by, origin = EXCLUDED.origin, updated_at = NOW()`,
        [appId, JSON.stringify(changed), userId, origin],
    );
}

/** The runtime and headless tests always load the same checked, immutable bytes, including legacy bundles. */
export async function readProjectBundle(store: CodeStore, appId: string, build: BuildRow | null, hash: string): Promise<Buffer | null> {
    if (!build || build.status !== 'ok' || build.artifacts.bundle !== hash) return null;
    const bytes = await store.getBlob(appId, hash);
    return bytes && sha256Of(bytes) === hash ? bytes : null;
}

/** Verify both immutable blobs and their association before publication or cache reuse. */
export async function intactProject(store: CodeStore, appId: string, build: BuildRow, allowLegacy = false): Promise<boolean> {
    const { bundle, manifest } = build.artifacts;
    if (!bundle) return false;
    if (!manifest) {
        if (!allowLegacy || build.toolchain.includes('+vite-')) return false;
        return !!await readProjectBundle(store, appId, build, bundle);
    }
    return !!await verifiedManifest(store, appId, build);
}

/** Return the metadata only after both blobs and all of the build references agree. */
export async function verifiedManifest(store: CodeStore, appId: string, build: BuildRow) {
    const { bundle, manifest } = build.artifacts;
    if (!bundle || !manifest) return null;
    const [bytes, index] = await Promise.all([readProjectBundle(store, appId, build, bundle), store.getBlob(appId, manifest)]);
    if (!bytes || !index || sha256Of(index) !== manifest) return null;
    try {
        const data = JSON.parse(index.toString('utf8')) as Record<string, unknown>;
        return data.version === 1 && data.buildId === build.buildId && data.treeHash === build.treeHash
            && data.toolchain === build.toolchain && data.bundle === bundle
            && isDeepStrictEqual(data.libraries, build.libraries)
            && isDeepStrictEqual(data.imports, build.imports) ? data : null;
    } catch {
        return null;
    }
}
