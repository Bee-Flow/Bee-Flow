/** Internal app-engine outbox. Only attachment IDs from committed deletes belong here. */
export const OUTBOX = '"_retention_attachment_outbox"';
export const CREATE_OUTBOX = `CREATE TABLE IF NOT EXISTS ${OUTBOX} (id TEXT PRIMARY KEY NOT NULL)`;

/** The ledger field key reserved for app assets. */
export const ASSET_FIELD_KEY = 'app:asset';

type Row = Record<string, unknown>;

/** File descriptors may have been JSON-encoded more than once by older writers. */
export function attachmentIds(fields: string[], rows: Row[] = []): string[] {
    const ids: string[] = [];
    for (const row of rows) {
        for (const field of fields) {
            let parsed = row[field];
            for (let i = 0; i < 3 && typeof parsed === 'string'; i++) {
                try { parsed = JSON.parse(parsed); } catch { parsed = null; break; }
            }
            if (!parsed || typeof parsed !== 'object') continue;
            for (const d of (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ kind?: string; fileId?: string } | null>) {
                if (d?.kind === 'studio_attachment' && typeof d.fileId === 'string' && d.fileId) ids.push(d.fileId);
            }
        }
    }
    return ids;
}

/** Limit the number of bind parameters for either engine. */
export function enqueueAttachments(ids: string[]) {
    const unique = [...new Set(ids)];
    const inserts: Array<{ sql: string; params: string[] }> = [];
    for (let n = 0; n < unique.length; n += 250) {
        const params = unique.slice(n, n + 250);
        inserts.push({ sql: `INSERT INTO ${OUTBOX} (id) VALUES ${params.map(() => '(?)').join(', ')} ON CONFLICT (id) DO NOTHING`, params });
    }
    return inserts;
}
