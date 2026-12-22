import { createRequire } from 'node:module';
import { actionFile } from './actionFileAccess.mts';
import { fileIdsFromRows } from './fileValues.mts';
import type { Viewer } from './actionExecutor/shared.js';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;
type App = { id: string; userId: string };
type Change = { table: unknown; values?: Obj; rows?: Obj[] };
type Context = { viewer?: unknown; model?: unknown };

export function attachmentsOf({ table, values, rows }: Change): string[] {
    const fields = (table as { fields?: { type: string; key: string }[] })?.fields;
    if (!Array.isArray(fields)) return [];
    const files = fields.filter(f => f.type === 'file');
    return files.length ? fileIdsFromRows(files, rows ?? (values ? [values] : []), true) : [];
}

function unavailable() {
    return Object.assign(new Error('A file is no longer available to this user.'), { status: 403, code: 'attachment_unavailable' });
}

/** A form save, bulk update and atomic multi-table operation all pass through
 * this boundary before app storage is touched. Keep it a no-op on ordinary
 * writes. A reservation is advisory for cleanup only, never an access grant. */
export async function withRecordUploads<T>(app: App, ctx: Context, changes: Change[], write: () => Promise<T>): Promise<T> {
    const ids = [...new Set(changes.flatMap(attachmentsOf))].sort();
    if (!ids.length) return write();
    const store = nodeRequire('../stores/studioAppDataStore') as typeof import('../stores/studioAppDataStore.js');
    const viewer = ctx.viewer as Viewer | undefined;
    if (!viewer?.id) throw unavailable();
    const scope = { viewer, viewerId: viewer.id, role: viewer.role };
    if (viewer.id !== app.userId) {
        for (const id of ids) {
            const file = await actionFile(app, id, scope, ctx.model);
            if (!file) throw unavailable();
        }
    }
    if (!await store.reserveUploads(ids, app.id, app.userId)) throw unavailable();
    try {
        return await write();
    } finally {
        // A post-commit cleanup failure must not make a client repeat the write.
        // Leave the reservation in place if the ledger cannot confirm release.
        await store.releaseUploads(ids, app.id, app.userId).catch((error: unknown) =>
            nodeRequire('../utils/bestEffort').bestEffort('appStudio/recordUploads:release', error));
    }
}
