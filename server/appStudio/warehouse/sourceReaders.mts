/**
 * The reader of a source, by its kind: a REST address or an integration's tool page by page
 * (connectorReader, paging.mts), a file from the app's attachments row by row (fileSource.mts), a
 * table or view of the owner's database (databaseSource.mts), the rows pushed to a source's inbox
 * (inbox.mts).
 * A load run, an inspection and a trial run all read through here.
 */

import { createRequire } from 'node:module';

import type { LoadApp, SourceReader } from './loadRun.mts';
import { nextPageToken, pageRequest, pagingOf } from './paging.mts';
import { rowKeyRenamer } from './sourceKeys.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

type RunConnector = (c: Obj, o: Obj) => Promise<{ rows?: Obj[]; nextPage?: unknown }>;
const runConnectorOf = (): RunConnector => (nodeRequire('../connectors.js') as { runConnector: RunConnector }).runConnector;

/**
 * Reads a connector page by page (paging.mts); `since` goes in the cursor's placeholder. The rows'
 * property names become raw table keys (sourceKeys.mts: "orderId" is read as "order_id"), so the
 * columns an inspection proposes are the ones a trial and a load find.
 */
export function connectorReader(connector: Obj, app: LoadApp, load: Obj, runConnector: RunConnector = runConnectorOf()): SourceReader {
    const paging = pagingOf(load);
    const rename = rowKeyRenamer();
    return async (page, since) => {
        const cursor = isObject(load.cursor) ? load.cursor : null;
        const req = pageRequest(paging, connector, page);
        const params: Obj = { ...req.params };
        if (cursor && typeof cursor.param === 'string' && since !== null) params[cursor.param] = since;
        const out = await runConnector(req.connector, { app, viewerId: app.userId, params, systemArgs: params, rowCap: 1_000_000 });
        const rows = Array.isArray(out.rows) ? out.rows.filter(isObject) : [];
        const mapped = rows.map(rename);
        const renamed = rename.renamed();
        return { rows: mapped, next: nextPageToken(paging, page, rows.length, out.nextPage), ...(renamed.length ? { renamed } : {}) };
    };
}

/** The reader of a source; `forLoad`: a load run, which reads a database only at the host the source was confirmed with. */
export function sourceReader(connector: Obj, app: LoadApp, load: Obj, o: { forLoad?: boolean } = {}): SourceReader {
    if (connector.kind === 'file') return (nodeRequire('./fileSource.mts') as typeof import('./fileSource.mts')).fileSourceReader(connector, app);
    if (connector.kind === 'database') {
        const db = nodeRequire('./databaseSource.mts') as typeof import('./databaseSource.mts');
        return db.databaseSourceReader(connector, app, load, db.realDatabaseDeps(), o);
    }
    if (connector.kind === 'push') return (nodeRequire('./inbox.mts') as typeof import('./inbox.mts')).inboxReader(connector, app, load);
    return connectorReader(connector, app, load);
}
