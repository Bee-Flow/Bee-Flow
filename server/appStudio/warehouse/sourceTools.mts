/**
 * The warehouse's builder tools that change the data model:
 *
 *   app_upsert_source  { sourceId?, name?, kind?, connection?, table?, load, dryRun? }
 *                      a source (a connector with a load block) and its raw table, as a DRAFT:
 *                      it loads nothing until the owner confirms it in the Sources tab, and it
 *                      never carries a credential (a REST source names a saved connection in
 *                      auth.credentialProvider; without one it answers "a connection is needed").
 *                      dryRun: true checks and shows what would be saved, without saving.
 *   app_remove_source  { sourceId } a source and its raw table, with the queued runs of the
 *                      source cancelled; refused while a relation, a dataset or a measure reads
 *                      the table. The confirmation card names the rows and what reads them.
 *
 * Both save through persistDataModel with a rebase (the same change applied again on a newer
 * model). In the product a save waits for the user's confirmation (heldSources.mts); over MCP it
 * is refused until MCP has its own confirmation.
 */

import { createRequire } from 'node:module';

import {
    LOAD_CONNECTOR_KINDS, RAW_FIELD_TYPES, isRawTable, withNeededVersion,
} from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { readersOf } from './dataModelView.mts';
import { appOf, gateOf, toolDeps, type Draft, type ToolDeps } from './toolDeps.mts';

const nodeRequire = createRequire(import.meta.url);
const ids = nodeRequire('../../core/dataEngine/dataModel/ids.js') as { newTableId: () => string; newFieldId: () => string; newConnectorId: () => string };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObject) : []);
const KEY_RE = /^[a-z][a-z0-9_]{0,62}$/;
const CONNECTION_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    rest: ['url', 'method', 'rowsPath', 'nextPagePath', 'params', 'credentialProvider', 'authHeader'],
    integration_tool: ['integrationId', 'tool', 'fixedArgs', 'rowsPath'],
    file: ['attachmentId', 'fileName', 'format', 'sheet', 'headerRow', 'skipRows'],
});

export type Refusal = { error: string; _fixHint?: string; code?: string; readers?: string[] };

/**
 * The connector fields a kind takes from `connection` (credentials never: only a provider name).
 * A change that gives no connection keeps the source's own; a file source's settings given in part
 * go over the ones it had.
 */
function connectorFields(kind: string, connection: Obj, before: Obj | null): Obj | Refusal {
    const allowed = CONNECTION_KEYS[kind] || [];
    const extra = Object.keys(connection).filter((k) => !allowed.includes(k));
    if (extra.length) return { error: `connection has keys a ${kind} source does not take: ${extra.join(', ')}.`, _fixHint: `A ${kind} source takes ${allowed.join(', ')}. Credentials are never part of a source: name a saved connection (app_list_saved_connections).` };
    const out: Obj = {};
    for (const k of allowed) if (connection[k] !== undefined && !['credentialProvider', 'authHeader', 'attachmentId', 'fileName', 'format', 'sheet', 'headerRow', 'skipRows'].includes(k)) out[k] = connection[k];
    if (kind === 'rest' && typeof connection.credentialProvider === 'string') {
        out.auth = { type: typeof connection.authHeader === 'string' ? 'header' : 'bearer', ...(typeof connection.authHeader === 'string' ? { header: connection.authHeader } : {}), credentialProvider: connection.credentialProvider };
    }
    if (kind === 'file' && (!before || Object.keys(connection).length)) out.file = fileBlock(connection, before);
    return out;
}

/** A file source's `file` block: the settings given, over the ones the source had, over the defaults. */
function fileBlock(connection: Obj, before: Obj | null): Obj {
    const had = before && isObject(before.file) ? before.file : {};
    const given = (k: string, dflt: unknown): unknown => connection[k] ?? had[k] ?? dflt;
    const sheet = given('sheet', undefined);
    // A new file goes with its own name: the old one's name does not carry over to it.
    const fileName = connection.attachmentId !== undefined && connection.attachmentId !== had.attachmentId ? connection.fileName : given('fileName', undefined);
    return {
        attachmentId: given('attachmentId', undefined), format: given('format', 'csv'),
        ...(sheet !== undefined ? { sheet } : {}), ...(typeof fileName === 'string' && fileName ? { fileName } : {}),
        headerRow: given('headerRow', 1), skipRows: given('skipRows', 0),
    };
}

const textOr = (v: unknown, dflt: unknown): unknown => (typeof v === 'string' && v ? v : dflt);

/** The fields of a proposal, with the ids of the fields the table had kept by key. */
function proposedFields(fields: Obj[], before: Obj | null): Obj[] | Refusal {
    const bad = fields.filter((f) => typeof f.key !== 'string' || !KEY_RE.test(f.key) || (f.type !== undefined && !RAW_FIELD_TYPES.includes(String(f.type))));
    if (bad.length) return { error: `table.fields has fields a raw table cannot hold: ${bad.map((f) => JSON.stringify(f.key)).join(', ')}.`, _fixHint: `A key is lower_snake_case; a type is one of ${RAW_FIELD_TYPES.join(', ')}.` };
    if (!fields.length) return arr(before?.fields);
    const old = new Map(arr(before?.fields).map((f) => [String(f.key), f]));
    return fields.map((f) => ({ id: old.get(String(f.key))?.id ?? ids.newFieldId(), key: f.key, name: textOr(f.name, f.key), type: f.type ?? 'text' }));
}

/** The raw table of a proposal: its fields with ids kept where the key is known. */
function rawTableOf(proposal: Obj, before: Obj | null): Obj | Refusal {
    if (!before && !arr(proposal.fields).length) return { error: 'table.fields is required for a new source: the columns of the raw table, [{ key, name?, type }].', _fixHint: 'app_inspect_source proposes them from the source\'s first page.' };
    const fields = proposedFields(arr(proposal.fields), before);
    if ('error' in fields) return fields;
    const key = textOr(proposal.key, before?.key);
    if (typeof key !== 'string' || !KEY_RE.test(key)) return { error: 'table.key is required: the lower_snake_case key of the raw table (for example "orders_raw").' };
    return {
        ...(before ?? {}),
        id: before?.id ?? ids.newTableId(), key, name: textOr(proposal.name, before?.name ?? key),
        layer: 'raw', fields,
        ...(Array.isArray(proposal.subjectFields) ? { subjectFields: proposal.subjectFields } : {}),
        access: { default: 'owner', roles: {}, rowFilters: {} },
    };
}

type Plan = { model: Obj; source: Obj; table: Obj; created: boolean };

/** The source being changed (null for a new one) and its kind, or the refusal. */
function sourceKind(conns: Obj[], args: Obj): { before: Obj | null; kind: string } | Refusal {
    const before = typeof args.sourceId === 'string' ? conns.find((c) => c.id === args.sourceId) ?? null : null;
    if (typeof args.sourceId === 'string' && !before) return { error: `Unknown sourceId ${JSON.stringify(args.sourceId)}.`, _fixHint: 'Leave sourceId out to add a new source.' };
    const kind = String(before?.kind ?? args.kind ?? '');
    if (!LOAD_CONNECTOR_KINDS.includes(kind)) return { error: `kind must be one of ${LOAD_CONNECTOR_KINDS.join(', ')}.` };
    if (before && args.kind !== undefined && args.kind !== before.kind) return { error: 'The kind of a source does not change: remove it and add a new one.' };
    return { before, kind };
}

/** The raw table a source loads, or null. */
function rawTargetOf(source: Obj | null, tables: Obj[]): Obj | null {
    const load = source && isObject(source.load) ? source.load : null;
    return load ? tables.find((t) => t.id === load.target && isRawTable(t)) ?? null : null;
}

/** The model with the upsert applied; a pure function of (model, args), so it is its own rebase. */
export function planUpsert(model: unknown, args: Obj, newIds: { source: string } = { source: ids.newConnectorId() }): Plan | Refusal {
    const m = isObject(model) ? model : {};
    const conns = arr(m.connectors);
    const tables = arr(m.tables);
    const which = sourceKind(conns, args);
    if ('error' in which) return which;
    const { before, kind } = which;
    const fields = connectorFields(kind, isObject(args.connection) ? args.connection : {}, before);
    if ('error' in fields) return fields as Refusal;
    const beforeTable = rawTargetOf(before, tables);
    const table = rawTableOf(isObject(args.table) ? args.table : {}, beforeTable);
    if ('error' in table) return table as Refusal;
    if (!isObject(args.load)) return { error: 'load is required: { strategy: "full" | "incremental" | "append", key: [<field keys>], cursor?, paging?, deletes?, schedule? }.' };
    const name = textOr(args.name, before ? undefined : table.name);
    const source: Obj = { ...(before ?? { id: newIds.source, kind }), ...fields, ...(name ? { name } : {}), load: { ...args.load, target: table.id } };
    const nextTables = beforeTable ? tables.map((t) => (t.id === beforeTable.id ? table : t)) : [...tables, table];
    const nextConns = before ? conns.map((c) => (c.id === before.id ? source : c)) : [...conns, source];
    return { model: withNeededVersion({ ...m, tables: nextTables, connectors: nextConns }), source, table, created: !before };
}

/** The validator's errors for a model, as the save would answer them. */
export function modelErrors(model: Obj): string[] {
    const dm = nodeRequire('../dataModel') as { validateDataModel?: (m: unknown) => { ok?: boolean; errors?: string[] } };
    if (typeof dm.validateDataModel !== 'function') return [];
    const v = dm.validateDataModel(model);
    return Array.isArray(v?.errors) ? v.errors : [];
}

/** Is the connection this source needs among the owner's saved connections? null when it is. */
export async function connectionRefusal(draft: Draft, source: Obj, deps: ToolDeps): Promise<Refusal | null> {
    let provider: string | null = null;
    if (source.kind === 'rest' && isObject(source.auth)) provider = String(source.auth.credentialProvider ?? '') || null;
    if (source.kind === 'integration_tool' && typeof source.integrationId === 'string') provider = deps.providerOf(source.integrationId);
    if (source.kind === 'file') {
        const file = isObject(source.file) ? source.file : {};
        if (typeof file.attachmentId !== 'string' || !(await deps.hasFile(appOf(draft), file.attachmentId))) {
            return { error: 'A file is needed: the file source names an attachment of this app that is not there.', code: 'file_required', _fixHint: 'Ask the user to upload the file in the source wizard; it gives the attachment id.' };
        }
        return null;
    }
    if (!provider) return null;
    const saved = await deps.connections(draft.userId);
    if (saved.some((c) => c.provider === provider && c.status !== 'revoked')) return null;
    return { error: `A connection is needed: the owner has no saved connection "${provider}".`, code: 'connection_required', _fixHint: 'Tell the user to connect it in Settings → Connections, then call this again. You never handle credentials.' };
}

const describe = (p: Plan): Obj => ({
    source: { id: p.source.id, name: p.source.name, kind: p.source.kind, load: p.source.load },
    table: { id: p.table.id, key: p.table.key, name: p.table.name, fields: arr(p.table.fields).map((f) => ({ key: f.key, type: f.type })), ...(p.table.subjectFields ? { subjectFields: p.table.subjectFields } : {}) },
});

/** The columns of the raw table a save converted (the store's migration report): each with how many values could not convert and were emptied. */
function retypedOf(persisted: Obj, tableId: unknown): Array<{ field: string; from: string; to: string; rows: number | null; cleared: number }> {
    const report = isObject(persisted.report) ? persisted.report : {};
    return arr(report.converted).filter((c) => c.tableId === tableId).map((c) => ({
        field: String(c.field), from: String(c.from), to: String(c.to),
        rows: typeof c.rows === 'number' ? c.rows : null, cleared: typeof c.unconvertible === 'number' ? c.unconvertible : 0,
    }));
}

/**
 * app_upsert_source. `saveOpts` go to the save as they are: the owner's settings form converts a
 * column whose type it changes (wizard.mts); the builder's call never passes them.
 */
export async function upsertSourceTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, saveOpts?: Obj): Promise<Obj> {
    const refused = await gateOf(draft, deps);
    if (refused) return refused;
    const a = isObject(args) ? args : {};
    const plan = planUpsert(draft.dataModel, a);
    if ('error' in plan) return plan as Refusal;
    const errors = modelErrors(plan.model);
    if (errors.length) return { error: 'The source does not validate.', errors: errors.slice(0, 12), _fixHint: 'Fix these and call app_upsert_source again (dryRun: true checks without saving).' };
    const noConnection = await connectionRefusal(draft, plan.source, deps);
    if (noConnection) return noConnection;
    if (a.dryRun === true) return { dryRun: true, created: plan.created, ...describe(plan), note: 'Nothing was saved. Show the user the table and key, then call again without dryRun.' };
    const sourceId = String(plan.source.id);
    const persisted = await deps.persist(draft, plan.model, (server) => {
        const again = planUpsert(server, { ...a, sourceId: plan.created ? undefined : sourceId }, { source: sourceId });
        return 'error' in again ? again : again.model;
    }, saveOpts);
    if (persisted.error) return persisted;
    if (persisted.invalid || persisted.ok !== true) return { error: 'The data model was not saved.', ...persisted };
    const retyped = retypedOf(persisted, plan.table.id);
    return {
        saved: true, created: plan.created, ...describe(plan), ...(retyped.length ? { retyped } : {}),
        note: 'Saved as a draft: it loads nothing until the owner confirms it in the Sources tab. Try it first with app_run_data_job { sourceId, mode: "trial" }.',
    };
}

/** The model without the source and its raw table; its own rebase. */
export function planRemove(model: unknown, sourceId: string): { model: Obj; source: Obj; tableId: string | null } | Refusal {
    const m = isObject(model) ? model : {};
    const source = arr(m.connectors).find((c) => c.id === sourceId && isObject(c.load));
    if (!source) return { error: `Unknown sourceId ${JSON.stringify(sourceId)}.` };
    const tableId = typeof (source.load as Obj).target === 'string' ? String((source.load as Obj).target) : null;
    const readers = tableId ? readersOf(m, tableId) : [];
    if (readers.length) return { error: `The raw table of this source is still read by ${readers.join(', ')}.`, code: 'source_in_use', readers, _fixHint: 'Remove or change those first, then remove the source.' };
    return {
        model: { ...m, connectors: arr(m.connectors).filter((c) => c.id !== sourceId), tables: arr(m.tables).filter((t) => t.id !== tableId) },
        source, tableId,
    };
}

/**
 * The save options that carry a person's reason why the raw table goes (it was part of the live
 * app): the save's check asks it by the table's key. Only the owner's dialog gives one
 * (wizard.mts); the builder's arguments never do, so the AI cannot answer for a person.
 */
function reasonOpts(model: unknown, tableId: string | null, personReason: string | undefined): Obj | undefined {
    const reason = typeof personReason === 'string' ? personReason.trim() : '';
    const tables = isObject(model) ? arr(model.tables) : [];
    const tableKey = tableId ? String(tables.find((t) => t.id === tableId)?.key ?? '') : '';
    return reason && tableKey ? { goLive: { reasons: [{ kind: 'table', name: tableKey, reason }] } } : undefined;
}

/** app_remove_source; `personReason` is the owner's answer from the Sources tab's dialog, never a tool argument. */
export async function removeSourceTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, personReason?: string): Promise<Obj> {
    const refused = await gateOf(draft, deps);
    if (refused) return refused;
    const a = isObject(args) ? args : {};
    const sourceId = String(a.sourceId ?? '');
    const plan = planRemove(draft.dataModel, sourceId);
    if ('error' in plan) return plan as Refusal;
    const saveOpts = reasonOpts(draft.dataModel, plan.tableId, personReason);
    // The source and its raw table go in one save: the model validates only without both.
    const persisted = await deps.persist(draft, plan.model, (server) => {
        const again = planRemove(server, sourceId);
        return 'error' in again ? again : again.model;
    }, saveOpts);
    if (persisted.error) return persisted;
    if (persisted.invalid || persisted.ok !== true) return { error: 'The data model was not saved.', ...persisted };
    const cancelled = await deps.cancelQueued(String(draft.appId), sourceId).catch(() => 0);
    const app = appOf(draft);
    await deps.audit('studio_wh_source_removed', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, draft.userId, { sourceId, tableId: plan.tableId }).catch(() => {});
    return { removed: true, sourceId, tableId: plan.tableId, cancelledRuns: cancelled };
}
