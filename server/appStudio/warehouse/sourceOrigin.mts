/**
 * Where a source reads and with what: the host and the saved connection of a REST source, the
 * integration and tool of an integration source, the file of a file source. A confirmation is for
 * exactly this, so the chat's confirmation card (heldSources.mts), the AI's refusal before the
 * owner confirmed (sourceReadTools.mts) and the Sources tab (warehouseService.mts) all name it.
 *
 * Pure: no imports.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
export const quoted = (t: unknown): string => `"${String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)}"`;

const hostOf = (url: unknown): string | null => {
    if (typeof url !== 'string' || !url) return null;
    try { return new URL(url).host || null; } catch { return url.slice(0, 80); }
};

export type SourceOrigin = { host: string | null; connection: string | null; integration: string | null; tool: string | null; file: string | null; database?: string | null };

export function originOf(c: Obj): SourceOrigin {
    const file = isObject(c.file) ? c.file : {};
    // A database source: the host its saved connection points at, as the save wrote it (databasePin.mts).
    const dbHost = c.kind === 'database' && isObject(c.database) ? textOrNull(c.database.server) : null;
    return {
        host: c.kind === 'rest' ? hostOf(c.url) : dbHost,
        connection: c.kind === 'rest' && isObject(c.auth) ? textOrNull(c.auth.credentialProvider) : null,
        integration: c.kind === 'integration_tool' ? textOrNull(c.integrationId) : null,
        tool: c.kind === 'integration_tool' ? textOrNull(c.tool) : null,
        // The name it was uploaded with; a source saved before names kept none.
        file: c.kind === 'file' ? textOrNull(file.fileName) : null,
        // A database source: the table or view, and the saved connection by its id (never a credential).
        ...(c.kind === 'database' && isObject(c.database) ? { database: textOrNull(c.database.relation) } : {}),
    };
}

/** The sentence a card or a refusal names it with. */
export function whereItReads(kind: unknown, c: Obj): string {
    const o = originOf({ ...c, kind });
    if (kind === 'rest') {
        return `It reads ${o.host ? `from ${quoted(o.host)}` : 'from an address not given yet'}${o.connection ? ` and signs in there with your saved connection ${quoted(o.connection)}` : ' without a saved connection'}.`;
    }
    if (kind === 'integration_tool') return `It reads with the integration ${quoted(o.integration)}${o.tool ? `, tool ${quoted(o.tool)}` : ''}, signed in as you.`;
    if (kind === 'database') {
        const engine = isObject(c.database) && c.database.engine === 'firebird' ? 'Firebird' : 'PostgreSQL';
        const where = o.host ? `on the server ${quoted(o.host)}` : 'on a server not known yet (the saved connection is not there)';
        return `It reads ${o.database ? `the table or view ${quoted(o.database)}` : 'a table or view'} of your ${engine} database ${where} with your saved connection, read only.`;
    }
    if (kind === 'push') return 'It takes the rows another system sends to its address; nothing is read from anywhere.';
    if (kind === 'file') return o.file ? `It reads the uploaded file ${quoted(o.file)}.` : 'It reads a file uploaded to the app.';
    return '';
}
