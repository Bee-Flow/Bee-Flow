/**
 * Listings of the object store with what a retention sweep needs, in whichever mode the store runs:
 *
 *   listChildPrefixes('users/')            -> ['users/<id>/', ...]   one level down, no objects
 *   listDated('users/<id>/previews/')      -> [{ key, lastModified }, ...]
 *
 * The store's state (mode, root resolver, client) is handed in by storageStore.js at call time, as for
 * prefixErasure.js; nothing here reads the environment. Local mode skips the `.meta` / `.tags` side files.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

interface S3Like { send: (command: unknown) => Promise<unknown> }

export interface ListingDeps {
    mode: 's3' | 'local' | null;
    localPathFor: (key: string) => string;
    s3: S3Like | null;
    bucket: string;
}

export interface DatedKey { key: string; lastModified: Date }

interface ListPage {
    Contents?: Array<{ Key?: string; LastModified?: Date }>;
    CommonPrefixes?: Array<{ Prefix?: string }>;
    IsTruncated?: boolean;
    NextContinuationToken?: string;
}

function isSideFile(name: string): boolean {
    return name.endsWith('.meta') || name.endsWith('.tags');
}

async function s3Pages(prefix: string, delimiter: string | undefined, deps: ListingDeps, onPage: (page: ListPage) => void): Promise<void> {
    if (!deps.s3) throw new Error('StorageStore not initialized');
    const { ListObjectsV2Command } = nodeRequire('@aws-sdk/client-s3') as { ListObjectsV2Command: new (input: object) => unknown };
    let token: string | undefined;
    do {
        const page = await deps.s3.send(new ListObjectsV2Command({ Bucket: deps.bucket, Prefix: prefix, Delimiter: delimiter, ContinuationToken: token })) as ListPage;
        onPage(page);
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
}

async function localDir(prefix: string, deps: ListingDeps): Promise<string | null> {
    const dir = deps.localPathFor(prefix.endsWith('/') ? prefix.slice(0, -1) : prefix);
    try {
        return (await fs.stat(dir)).isDirectory() ? dir : null;
    } catch {
        return null;
    }
}

/** The "directories" one level under `prefix` (which ends in '/'), each ending in '/'. */
export async function listChildPrefixes(prefix: string, deps: ListingDeps): Promise<string[]> {
    if (deps.mode === 'local') {
        const dir = await localDir(prefix, deps);
        if (!dir) return [];
        const entries = await fs.readdir(dir, { withFileTypes: true });
        return entries.filter((e) => e.isDirectory()).map((e) => `${prefix}${e.name}/`);
    }
    const out: string[] = [];
    await s3Pages(prefix, '/', deps, (page) => {
        for (const p of page.CommonPrefixes ?? []) if (p.Prefix) out.push(p.Prefix);
    });
    return out;
}

/** Every object under `prefix`, with when it was last written. */
export async function listDated(prefix: string, deps: ListingDeps): Promise<DatedKey[]> {
    if (deps.mode === 'local') {
        const root = await localDir(prefix, deps);
        if (!root) return [];
        const out: DatedKey[] = [];
        const walk = async (dir: string): Promise<void> => {
            for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) await walk(full);
                else if (!isSideFile(entry.name)) {
                    const rel = path.relative(root, full).split(path.sep).join('/');
                    out.push({ key: `${prefix}${rel}`, lastModified: (await fs.stat(full)).mtime });
                }
            }
        };
        await walk(root);
        return out;
    }
    const out: DatedKey[] = [];
    await s3Pages(prefix, undefined, deps, (page) => {
        for (const o of page.Contents ?? []) if (o.Key && o.LastModified) out.push({ key: o.Key, lastModified: new Date(o.LastModified) });
    });
    return out;
}

/** The two listings bound to the store's live state, read at call time (storageStore.js spreads them into its exports). */
export function storeListings(state: () => ListingDeps) {
    return {
        listChildPrefixes: (prefix: string): Promise<string[]> => listChildPrefixes(prefix, state()),
        listDated: (prefix: string): Promise<DatedKey[]> => listDated(prefix, state()),
    };
}
