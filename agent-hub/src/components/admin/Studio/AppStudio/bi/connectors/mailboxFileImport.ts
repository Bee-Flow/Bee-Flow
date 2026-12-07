/**
 * A mailbox connector's file import, the pure parts of its editor: the setting's shape
 * (server/appStudio/mailboxFileImport.mts holds the rules), the tables it may write
 * into, the fields a column can fill, and which mail accounts the person may be shown.
 */
import type { ModelField, ModelTable } from '../../tables/tablesManagerModel';
import type { Connector } from './connectorModel';

export const IMPORT_FORMATS = ['xlsx', 'xls', 'csv', 'tsv', 'json'] as const;
export type ImportFormat = typeof IMPORT_FORMATS[number];

/** connector.fileImport, as the server stores it. */
export interface FileImportSetting {
    tableId?: string;
    fileTypes?: ImportFormat[];
    nameContains?: string;
    sheet?: string | number;
    headerRow?: number;
    columns?: Record<string, string>;
    fileNameField?: string;
    /** Field keys whose values identify a row; without them every row is added. */
    matchOn?: string[];
    /** Rows an earlier file of the import added that the new file lacks are removed. */
    removeMissing?: boolean;
}

/** The field types a column of a file can fill (IMPORTABLE_FIELD_TYPES on the server). */
const IMPORTABLE = new Set(['text', 'richtext', 'number', 'date', 'datetime', 'bool', 'select']);

export function importableFields(table: ModelTable | null | undefined): ModelField[] {
    return (table?.fields || []).filter((f) => !!f.key && IMPORTABLE.has(String(f.type)));
}

export function textFields(table: ModelTable | null | undefined): ModelField[] {
    return (table?.fields || []).filter((f) => !!f.key && f.type === 'text');
}

/** The tables the rows may go into: not the ones the connector writes its mail into. */
export function importTargetTables(connector: Connector, tables: ModelTable[]): ModelTable[] {
    const own = new Set<string>([connector.sync?.tableId, ...(connector.sync?.children || []).map((c) => c?.tableId)].filter((id): id is string => !!id));
    return tables.filter((t) => !own.has(t.id));
}

/**
 * A setting with one key changed. An empty value removes the key, so the server never
 * sees an empty optional (it refuses those).
 */
export function withImportKey(setting: FileImportSetting, key: keyof FileImportSetting, value: unknown): FileImportSetting {
    const next: Record<string, unknown> = { ...setting };
    const empty = value === undefined || value === null || value === ''
        || (Array.isArray(value) && value.length === 0)
        || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0);
    if (empty) delete next[key];
    else next[key] = value;
    return next as FileImportSetting;
}

/**
 * The setting pointed at another table: the key fields, column mappings and file-name field that
 * table does not have are dropped, so no field of the old table is left behind where nothing on
 * screen shows it (the server refuses a key or column that is not a field of the table). Without
 * a table (none chosen yet) the rest is kept as it is.
 */
export function retargetImport(setting: FileImportSetting, tableId: string, table: ModelTable | null | undefined): FileImportSetting {
    let next = withImportKey(setting, 'tableId', tableId);
    if (!table) return next;
    const fillable = new Set(importableFields(table).map((field) => String(field.key)));
    const texts = new Set(textFields(table).map((field) => String(field.key)));
    next = withImportKey(next, 'matchOn', (setting.matchOn || []).filter((k) => fillable.has(k)));
    next = withImportKey(next, 'columns', Object.fromEntries(Object.entries(setting.columns || {}).filter(([k]) => fillable.has(k))));
    if (setting.fileNameField && !texts.has(setting.fileNameField)) next = withImportKey(next, 'fileNameField', undefined);
    return next;
}

/** The sheet as typed: a whole number is a position, anything else a name. */
export function sheetFromInput(text: string): string | number | undefined {
    const s = text.trim();
    if (!s) return undefined;
    const n = Number(s);
    return Number.isInteger(n) && n >= 1 && String(n) === s ? n : s;
}

export type MailProvider = 'gmail' | 'outlook';

/** Which mail accounts the person may be shown: the ones they use, else the ones they may connect. */
export interface MailAccounts {
    /** The settings read has answered. */
    known: boolean;
    /** The mail providers the person uses (signed in with, or connected). */
    inUse: MailProvider[];
    /** The mail providers the organisation lets its members connect. */
    offered: MailProvider[];
}

const MAIL_PROVIDER_OF: Readonly<Record<string, MailProvider>> = Object.freeze({ google: 'gmail', microsoft: 'outlook' });

/** The mail half of useAvailableProviders' answer. */
export function mailAccountsFrom(providers: { known: boolean; inUse: string[]; offered: string[] }): MailAccounts {
    const pick = (list: string[]) => list.map((p) => MAIL_PROVIDER_OF[p]).filter((p): p is MailProvider => !!p);
    return { known: providers.known, inUse: pick(providers.inUse), offered: pick(providers.offered) };
}

/**
 * The providers the mail-provider choice lists: the ones in use, else the ones that may be
 * connected, and always the one the connector already has. Before the settings read has
 * answered nothing is listed but that one: a provider is never named on a guess.
 */
export function providerOptions(accounts: MailAccounts | null | undefined, current: string | undefined): MailProvider[] {
    const base = !accounts?.known ? [] : (accounts.inUse.length ? accounts.inUse : accounts.offered);
    const out = [...base];
    if ((current === 'gmail' || current === 'outlook') && !out.includes(current)) out.push(current);
    return out;
}

/** The account name a sentence may use: only when the person uses exactly one. */
export function signedInAccountName(accounts: MailAccounts | null | undefined): 'Google' | 'Microsoft' | null {
    if (!accounts || accounts.inUse.length !== 1) return null;
    return accounts.inUse[0] === 'gmail' ? 'Google' : 'Microsoft';
}
