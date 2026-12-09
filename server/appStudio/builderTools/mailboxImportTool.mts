/**
 * app_set_mailbox_import and app_preview_mailbox_import: the AI builder and the Studio MCP
 * set up a mailbox connector that imports attached spreadsheets into an app table, and
 * look at what it would bring in before they save it (appStudio/mailboxFileImport.mts has
 * the rules, mailboxFileImportRun.mts the import).
 *
 * OWNER ONLY. A mailbox connector reads the mail of the account it runs as, which is the app
 * owner's. Another editor of the app could otherwise point the owner's mailbox at a table they
 * can read, so both tools refuse anyone but the owner, at call time.
 *
 * A connector these tools create stores only what the import needs: message bodies are not
 * copied (includeBody false), and the mail is kept 30 days, longer than the 7 days the sync
 * looks back, so no message is ever seen as new twice.
 *
 * Without a tableId the preview reads the newest matching file and proposes a table for it (one
 * field per column, with the type appStudio/columnTypeDetect.mts detects); app_set_mailbox_import
 * with createTable: true creates that table and points the import at it in one step
 * (mailboxImportTable.mts).
 */

import { createRequire } from 'node:module';
import { IMPORT_FORMATS, type FileImportConfig, type ImportTable } from '../mailboxFileImport.mts';
import { overrideErrors, tableFromSample, type TableOverrides } from './mailboxImportTable.mts';
import type { DetectedColumn } from '../columnTypeDetect.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Draft = { appId?: unknown; userId?: unknown; dataModel?: unknown; dataModelVersion?: unknown };
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: Array<ImportTable & Obj>; connectors?: Obj[] };

export type MailImportDeps = {
    getApp: (appId: string) => Promise<App | null>;
    canWrite: (app: App, userId: string) => boolean;
    providerOfOwner: (userId: string) => Promise<'gmail' | 'outlook' | null>;
    preview: (app: App, model: Model, connector: Obj) => Promise<Obj>;
    /** The newest matching attached file and the table it proposes (appStudio/mailboxSamples.mts). */
    fileSample: (app: App, connector: Obj, settings: Obj) => Promise<Obj>;
    importLog: (appId: string, connectorId: string, limit: number) => Promise<unknown[]>;
    persist: (draftWrap: Draft, next: Model, rebase: (m: Model) => Model) => Promise<Obj>;
};

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAILBOX_KEY_FIELD = 'provider_message_id';
const NEW_RETENTION_DAYS = 30;
const NEW_SCHEDULE_MINUTES = 15;

/** Which mail provider the owner can read: the one account they hold a token for, else null. */
async function defaultProviderOfOwner(userId: string): Promise<'gmail' | 'outlook' | null> {
    const { getProviderAuth } = nodeRequire('../../auth/automationAuth');
    const has = async (p: string) => Boolean((await getProviderAuth(userId, p).catch(() => null))?.accessToken);
    const [google, microsoft] = await Promise.all([has('google'), has('microsoft')]);
    if (google === microsoft) return null;
    return google ? 'gmail' : 'outlook';
}

export function defaultDeps(): MailImportDeps {
    const shared = nodeRequire('./dataToolsShared');
    return {
        getApp: (appId) => nodeRequire('../../stores/studioAppStore').getStudioApp(appId),
        canWrite: (app, userId) => nodeRequire('../../stores/studioAppStore').canWriteStudioApp(app, userId),
        providerOfOwner: defaultProviderOfOwner,
        preview: (app, model, connector) => {
            const sync = nodeRequire('../connectorSync')._defaultDeps();
            const { previewFileImport } = nodeRequire('../mailboxFileImportPreview.mts');
            return previewFileImport(app, model, connector, { writeRecordBatch: sync.writeRecordBatch, compileKeyIndex: sync.compileKeyIndex, query: sync.query });
        },
        fileSample: (app, connector, settings) => nodeRequire('../mailboxSamples.mts').fileSample(app, connector, settings),
        importLog: (appId, connectorId, limit) => nodeRequire('../../stores/studioAppData/mailFileImports.mts').mailFileImportStore().list(appId, connectorId, limit),
        persist: (draftWrap, next, rebase) => shared.persistDataModel(draftWrap, next, { rebase }).then((res: Obj) => shared.dataModelPersistError(res) || res),
    };
}

/** The owner's app, or the refusal. */
async function ownerApp(draftWrap: Draft, deps: MailImportDeps, tool: string): Promise<{ app: App } | { refusal: Obj }> {
    const appId = typeof draftWrap.appId === 'string' ? draftWrap.appId : '';
    const userId = typeof draftWrap.userId === 'string' ? draftWrap.userId : '';
    if (!appId || !userId) return { refusal: { error: 'The app is not saved yet.', _fixHint: 'Create a table first (app_upsert_table saves the app), then call this tool again.' } };
    const app = await deps.getApp(appId).catch(() => null);
    if (!app || !deps.canWrite(app, userId)) return { refusal: { error: 'This app could not be read for you any more.', _fixHint: 'Reload the App Studio page; you may have lost edit access.' } };
    if (app.userId !== userId) {
        return { refusal: {
            error: `${tool} reads the mailbox of the app owner, so only the owner can use it.`,
            _fixHint: 'Ask the owner of the app to set up the mailbox import.',
        } };
    }
    return { app };
}

/** A sheet given as digits only ("2") is a position; the tool schema has one type per field, so it comes as text. */
function sheetOf(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    const text = value.trim();
    return text.length > 0 && text.length <= 3 && [...text].every((c) => c >= '0' && c <= '9') ? Number(text) : value;
}

/** The import settings the call gives, as the connector stores them (absent keys stay absent). */
function importFromArgs(args: Obj): FileImportConfig {
    const out: Obj = { tableId: args.tableId };
    for (const k of ['fileTypes', 'nameContains', 'sheet', 'headerRow', 'columns', 'fileNameField', 'matchOn', 'removeMissing', 'rowFilter']) {
        if (args[k] !== undefined && args[k] !== null) out[k] = k === 'sheet' ? sheetOf(args[k]) : args[k];
    }
    return out as FileImportConfig;
}

/** The mailbox settings the call gives for which mail is read. */
function mailboxFromArgs(args: Obj): Obj {
    const m = isObject(args.mailbox) ? args.mailbox : {};
    const out: Obj = {};
    if (m.mode === 'shared' || m.mode === 'personal') out.mode = m.mode;
    if (typeof m.address === 'string' && m.address.trim()) out.address = m.address.trim().toLowerCase();
    if (typeof m.folder === 'string' && m.folder.trim()) out.folder = m.folder.trim();
    if (typeof m.query === 'string') out.query = m.query;
    if (typeof m.name === 'string' && m.name.trim()) out.name = m.name.trim();
    if (out.mode === 'personal') out.address = undefined;
    return out;
}

/** A unique table key from a wish. */
function freeKey(model: Model, wish: string): string {
    const taken = new Set((model.tables || []).map((t) => t.key));
    let key = wish;
    for (let n = 2; taken.has(key); n += 1) key = `${wish}_${n}`;
    return key;
}

type Plan = { model: Model; connector: Obj; created: boolean; messagesTableId: string | null; addedTableIds?: string[] };

/**
 * The model with the connector the call describes: an existing one changed, or a new one with its
 * messages table. `noImport`: the connector without its file import yet (no table to point it at).
 */
/** An existing mailbox connector with the call's changes, or the refusal naming the ones there are. */
function planExisting(model: Model, connectors: Obj[], args: Obj, fileImport: FileImportConfig | undefined): Plan | { refusal: Obj } {
    const mailboxes = connectors.filter((c) => isObject(c) && c.kind === 'mailbox');
    const existing = mailboxes.find((c) => c.id === args.connectorId);
    if (!existing) {
        return { refusal: {
            error: `Unknown mailbox connector ${JSON.stringify(args.connectorId)}.`,
            _fixHint: mailboxes.length ? `Mailbox connectors in this app: ${mailboxes.map((c) => c.id).join(', ')}.` : 'This app has no mailbox connector yet: leave connectorId out to create one.',
        } };
    }
    const connector = stripUndefined({ ...existing, ...mailboxFromArgs(args), fileImport: args.off === true ? undefined : fileImport });
    return { model: { ...model, connectors: connectors.map((c) => (c === existing ? connector : c)) }, connector, created: false, messagesTableId: null };
}

async function planConnector(model: Model, args: Obj, app: App, deps: MailImportDeps, noImport = false): Promise<Plan | { refusal: Obj }> {
    const connectors = Array.isArray(model.connectors) ? model.connectors : [];
    const fileImport = noImport ? undefined : importFromArgs(args);
    if (typeof args.connectorId === 'string' && args.connectorId) return planExisting(model, connectors, args, fileImport);
    const named = isObject(args.mailbox) && (args.mailbox.provider === 'gmail' || args.mailbox.provider === 'outlook') ? args.mailbox.provider : null;
    const provider = named || await deps.providerOfOwner(app.userId);
    if (!provider) {
        return { refusal: {
            error: 'It is not clear which mail account to read: pass mailbox.provider ("gmail" for a Google account, "outlook" for a Microsoft one).',
            _fixHint: 'Use the account the owner signed in to Bee Flow with. If neither is connected, the owner connects one under Settings → Connections first.',
        } };
    }
    const { newTableId, newConnectorId } = nodeRequire('../../core/dataEngine/dataModel/ids');
    const { MAILBOX_TABLE_TEMPLATE } = nodeRequire('../mailboxTableTemplates');
    const messages = { id: newTableId(), key: freeKey(model, 'mail_messages'), name: 'Mail', icon: MAILBOX_TABLE_TEMPLATE.icon, fields: MAILBOX_TABLE_TEMPLATE.fields.map((f: Obj) => ({ ...f })) };
    const { name, ...mailbox } = mailboxFromArgs(args);
    const connector = stripUndefined({
        id: newConnectorId(), kind: 'mailbox', name: name || 'Mail import', provider, integrationId: provider, mode: 'personal', folder: 'inbox',
        ...mailbox, includeBody: false, includeAttachmentMeta: true,
        sync: { tableId: messages.id, mode: 'upsert', keyField: MAILBOX_KEY_FIELD, retentionDays: NEW_RETENTION_DAYS, schedule: { everyMinutes: NEW_SCHEDULE_MINUTES } },
        fileImport,
    });
    return { model: { ...model, tables: [...(model.tables || []), messages], connectors: [...connectors, connector] }, connector, created: true, messagesTableId: messages.id };
}

function stripUndefined(o: Obj): Obj {
    return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

/**
 * The plan as the store would hold it (defaults filled in: look-back, the date the mail is
 * kept by, the shared-mailbox mode), and everything the model gate says about its connector,
 * the file import included, before anything is saved or read.
 */
function canonicalPlan(plan: Plan): { plan: Plan; problems: string[] } {
    const { canonicalizeDataModel } = nodeRequire('../dataModel');
    const { validateConnectors } = nodeRequire('../dataModel/connectorValidate');
    const model = canonicalizeDataModel(plan.model).model as Model;
    const connector = (model.connectors || []).find((c) => c.id === plan.connector.id) || plan.connector;
    const errors: string[] = [];
    validateConnectors({ ...model, connectors: [connector] }, errors);
    return { plan: { ...plan, model, connector }, problems: errors };
}

const FIX_HINT = `tableId is the app table the rows go into (not the mail table). fileTypes: ${IMPORT_FORMATS.join(', ')}. sheet: a worksheet name or its position from 1. headerRow: from 1. columns: { "<field key>": "<column name in the file>" } for the fields whose column has another name. A shared mailbox needs mailbox.address.`;

async function prepare(draftWrap: Draft, args: Obj, deps: MailImportDeps, tool: string, noImport = false): Promise<{ app: App; plan: Plan } | { refusal: Obj }> {
    const owner = await ownerApp(draftWrap, deps, tool);
    if ('refusal' in owner) return owner;
    const model: Model = isObject(draftWrap.dataModel) ? structuredClone(draftWrap.dataModel) as Model : { tables: [], connectors: [] };
    const planned = await planConnector(model, isObject(args) ? args : {}, owner.app, deps, noImport);
    if ('refusal' in planned) return planned;
    const { plan, problems } = canonicalPlan(planned);
    if (problems.length) return { refusal: { error: problems.join('; '), _fixHint: FIX_HINT } };
    return { app: owner.app, plan };
}

/** A failure of the mailbox or the reader, worded for the model. */
function previewFailure(err: unknown): Obj {
    const e = err as { message?: string; code?: string };
    return {
        error: `The preview could not read the mailbox: ${String(e?.message || err).slice(0, 200)}`,
        ...(e?.code ? { code: e.code } : {}),
        _fixHint: e?.code === 'connection_required' || e?.code === 'shared_mailbox_denied'
            ? 'The owner has to connect the mail account (Settings → Connections) or get access to the shared mailbox; you cannot fix this from the builder.'
            : 'Check the folder, the search and the shared address, then preview again.',
    };
}

const LOG_ENTRIES = 20;

/** The newest entries of the connector's import log; an unreadable log is an empty one, never a failed preview. */
async function recentImports(app: App, connector: Obj, deps: MailImportDeps): Promise<unknown[]> {
    if (typeof connector.id !== 'string') return [];
    try {
        return await deps.importLog(app.id, connector.id, LOG_ENTRIES);
    } catch {
        return [];
    }
}

/** The import settings a file sample reads by: which files, which sheet, which row holds the names. */
function sampleSettings(args: Obj, fields?: unknown): Obj {
    const { tableId: _t, fileNameField: _f, matchOn: _m, removeMissing: _r, ...settings } = importFromArgs(args) as Obj;
    return { ...settings, ...(Array.isArray(fields) && fields.length ? { fields } : {}) };
}

/** A file sample cut to what the model needs: the file, its first rows, each column's kind and the table it proposes. */
function compactSample(sample: Obj): Obj {
    if (!sample.file) return { filesFound: 0, file: null };
    if (sample.problem) return { file: sample.file, message: sample.message, problem: sample.problem };
    const columns = (Array.isArray(sample.columns) ? sample.columns : []) as DetectedColumn[];
    return {
        file: sample.file, message: sample.message, sheets: sample.sheets, sheet: sample.sheet, headerRow: sample.headerRow,
        header: sample.header, rows: Array.isArray(sample.rows) ? sample.rows.slice(0, 10) : [],
        ...(sample.filter ? { rowFilter: sample.filter } : {}),
        columns: columns.map((c) => ({ column: c.header, kind: c.kind, type: c.field.type, ...(c.strays ? { wouldBeEmpty: c.strays } : {}), ...(c.choiceOptions ? { choiceOptions: c.choiceOptions } : {}) })),
        proposedTable: sample.proposal,
        ...(sample.proposedKey ? { proposedKey: sample.proposedKey, proposedKeyNote: 'A proposal from the first rows only: this column is filled and different on each of them. Pass it as matchOn when a file of the same list comes again (updates instead of duplicates).' } : {}),
        ...(sample.fit ? { fit: sample.fit } : {}),
    };
}

/** The proposed table for the preview; a file that cannot be read leaves it out rather than failing the preview. */
async function proposedFor(app: App, connector: Obj, args: Obj, fields: unknown, deps: MailImportDeps): Promise<Obj> {
    try {
        return { fileSample: compactSample(await deps.fileSample(app, connector, sampleSettings(args, fields))) };
    } catch {
        return {};
    }
}

export async function applyPreviewMailboxImport(draftWrap: Draft, args: Obj, deps: MailImportDeps = defaultDeps()): Promise<Obj> {
    const noTable = !isObject(args) || typeof args.tableId !== 'string' || !args.tableId;
    const ready = await prepare(draftWrap, { ...args, off: undefined }, deps, 'app_preview_mailbox_import', noTable);
    if ('refusal' in ready) return ready.refusal;
    try {
        if (noTable) {
            const sample = compactSample(await deps.fileSample(ready.app, ready.plan.connector, sampleSettings(args)));
            return { ok: true, dryRun: true, ...sample, note: NO_TABLE_NOTE };
        }
        const preview = await deps.preview(ready.app, ready.plan.model, ready.plan.connector);
        const target = (ready.plan.model.tables || []).find((t) => t.id === args.tableId);
        const proposed = await proposedFor(ready.app, ready.plan.connector, args, target?.fields, deps);
        const recent = await recentImports(ready.app, ready.plan.connector, deps);
        return {
            ok: true, dryRun: true, ...preview, ...proposed,
            ...(recent.length ? { recentImports: recent } : {}),
            note: 'Nothing was saved or written. These are the files the first sync would import (mail of the last 7 days that is not in the app yet) and their first rows as they would land in the table. Save it with app_set_mailbox_import.',
        };
    } catch (e) {
        return previewFailure(e);
    }
}

const NO_TABLE_NOTE = 'Nothing was saved. This is the newest attached file that matches, with the table it proposes (one field per column, '
    + 'its type detected from the values). To import into it, call app_set_mailbox_import with the same arguments and createTable: true '
    + '(optionally tableName, columnKinds, columnNames, skipColumns); or pass tableId of a table you already have.';

/** matchOn for a table made from the file: each entry a field key of it, or the name of its column in the file. */
function matchOnFor(matchOn: unknown, columns: Record<string, string>): string[] | undefined {
    if (!Array.isArray(matchOn) || !matchOn.length) return undefined;
    const byColumn = new Map(Object.entries(columns).map(([field, column]) => [String(column).trim().toLowerCase(), field]));
    return matchOn.map((m) => (Object.hasOwn(columns, String(m)) ? String(m) : byColumn.get(String(m).trim().toLowerCase()) ?? String(m)));
}

/** createTable: the table from the newest matching file, created with the import pointing at it. */
async function planWithNewTable(ready: { app: App; plan: Plan }, args: Obj, deps: MailImportDeps): Promise<Plan | { refusal: Obj }> {
    const problems = overrideErrors(args as TableOverrides);
    if (problems.length) return { refusal: { error: problems.join('; '), _fixHint: 'Kinds: whole, decimal, amount, percent, date, datetime, yesno, email, url, longtext, text, choice.' } };
    let sample: Obj;
    try {
        sample = await deps.fileSample(ready.app, ready.plan.connector, sampleSettings(args));
    } catch (e) {
        return { refusal: previewFailure(e) };
    }
    if (!sample.file) return { refusal: { error: 'No attached file in the recent mail matches, so there is nothing to build a table from.', _fixHint: 'Check the folder, fileTypes and nameContains with app_preview_mailbox_import, or create the table yourself with app_upsert_table and pass its tableId.' } };
    if (sample.problem) return { refusal: { error: `The newest matching file cannot be read: ${String((sample.problem as Obj).message)}`, _fixHint: 'Pick another file with nameContains or fileTypes, or set sheet / headerRow.' } };
    const { newTableId } = nodeRequire('../../core/dataEngine/dataModel/ids');
    const proposal = sample.proposal as { name: string };
    const built = tableFromSample(sample.columns as DetectedColumn[], proposal.name, args as TableOverrides, ready.plan.model, newTableId);
    const fileImport = stripUndefined({ ...importFromArgs(args), tableId: built.table.id, columns: built.columns, matchOn: matchOnFor(args.matchOn, built.columns) });
    const connector: Obj = { ...ready.plan.connector, fileImport };
    const model = {
        ...ready.plan.model,
        tables: [...(ready.plan.model.tables || []), built.table as ImportTable & Obj],
        connectors: (ready.plan.model.connectors || []).map((c) => (c.id === connector.id ? connector : c)),
    };
    const { plan, problems: invalid } = canonicalPlan({ ...ready.plan, model, connector, addedTableIds: [built.table.id] });
    return invalid.length ? { refusal: { error: invalid.join('; '), _fixHint: FIX_HINT } } : plan;
}

/** The saved plan laid over the server's latest model: this connector, and the tables the plan added. */
function rebaseFor(plan: Plan): (server: Model) => Model {
    const added = new Set([...(plan.created && plan.messagesTableId ? [plan.messagesTableId] : []), ...(plan.addedTableIds || [])]);
    return (server) => {
        const others = (server.connectors || []).filter((c) => c.id !== plan.connector.id);
        const tables = added.size ? [...(server.tables || []), ...(plan.model.tables || []).filter((t) => added.has(t.id))] : server.tables;
        return { ...server, tables, connectors: [...others, plan.connector] };
    };
}

export async function applySetMailboxImport(draftWrap: Draft, args: Obj, deps: MailImportDeps = defaultDeps()): Promise<Obj> {
    const createTable = isObject(args) && args.createTable === true;
    if (createTable && args.tableId) return { error: 'Pass tableId or createTable: true, not both.', _fixHint: 'createTable builds a new table from the newest matching file; tableId imports into a table you already have.' };
    const ready = await prepare(draftWrap, args, deps, 'app_set_mailbox_import', createTable);
    if ('refusal' in ready) return ready.refusal;
    const planned = createTable ? await planWithNewTable(ready, args, deps) : ready.plan;
    if ('refusal' in planned) return planned.refusal;
    const plan = planned;
    const saved = await deps.persist(draftWrap, plan.model, rebaseFor(plan));
    if (saved.error) return saved;
    const createdTableId = plan.addedTableIds?.[0];
    return {
        ok: true,
        connectorId: plan.connector.id,
        created: plan.created,
        ...(plan.messagesTableId ? { messagesTableId: plan.messagesTableId } : {}),
        ...(createdTableId ? { createdTableId, createdTable: (plan.model.tables || []).find((t) => t.id === createdTableId) } : {}),
        fileImport: plan.connector.fileImport ?? null,
        modelVersion: draftWrap.dataModelVersion,
        note: plan.connector.fileImport
            ? 'Saved. From the next sync on, every new mail in that folder has its matching attachments read and their rows added to the table; a mail is imported once. A file that cannot be imported is skipped and listed in the sync summary.'
            : 'The file import is off; the connector keeps reading mail into its table.',
    };
}
