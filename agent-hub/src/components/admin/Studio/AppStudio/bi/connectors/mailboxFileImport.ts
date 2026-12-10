/**
 * A mailbox connector's file import, the pure parts of its editor: the setting's shape
 * (server/appStudio/mailboxFileImport.mts holds the rules), the tables it may write
 * into, the fields a column can fill, and which mail accounts the person may be shown.
 */
import type { ModelField, ModelTable } from '../../tables/tablesManagerModel';
import type { Connector } from './connectorModel';
import type { SampleFilter } from './mailboxFileSample';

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
    /** A formula that decides per row of a file whether it is imported (rowFilter.ts); absent: every row. */
    rowFilter?: string;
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

/** How a file that comes again lands on the rows an earlier one brought. */
export type RepeatMode = 'add' | 'update' | 'replace';
export const REPEAT_MODES: readonly RepeatMode[] = ['add', 'update', 'replace'];

/**
 * The mode a setting stands for. `picked` is a choice the setting cannot carry yet: "update"
 * before a field to match on is ticked (the setting then still says "add every row").
 */
export function repeatModeOf(setting: FileImportSetting, picked: RepeatMode | null = null): RepeatMode {
    if (setting.removeMissing) return 'replace';
    return setting.matchOn?.length || picked === 'update' ? 'update' : 'add';
}

/** The setting after a mode was chosen: "add" forgets the match and the removal, "update" only the removal. */
export function withRepeatMode(setting: FileImportSetting, mode: RepeatMode): FileImportSetting {
    const next = withImportKey(setting, 'removeMissing', mode === 'replace' ? true : undefined);
    return mode === 'add' ? withImportKey(next, 'matchOn', undefined) : next;
}

/** What the column list needs of a file that was looked at (FileSample in mailboxFileSample.ts). */
export interface LookedAtFile {
    header?: string[];
    rows?: string[][];
    fit?: Array<{ column: string; field: string | null }>;
    /** With a row filter: the rows are the ones it keeps (FileSample.filter). */
    filter?: SampleFilter;
}

/** One field's choice of column: what is set, what it takes by itself, what the file offers, and a value of it. */
export interface ColumnChoice {
    /** The column the setting names; '' when the field takes the column with its own name. */
    value: string;
    /** The column the field takes by itself (same name), when the file has one. */
    auto: string | null;
    /** The file's columns, and the set one first when the file does not have it. */
    options: string[];
    /** The first value of the column the field takes. */
    example: string;
}

/** The column a field takes by itself: the one the fit gives it, unless another field was given that column. */
function ownColumn(fieldKey: string, columns: Record<string, string>, file: LookedAtFile): string | null {
    const fitted = (file.fit || []).find((f) => f.field === fieldKey)?.column;
    return fitted && !Object.values(columns).includes(fitted) ? fitted : null;
}

/** The first value of a column of the file, '' when the file has no such column. */
function firstValue(file: LookedAtFile, column: string | null): string {
    const at = column ? (file.header || []).indexOf(column) : -1;
    return at >= 0 ? String(file.rows?.[0]?.[at] ?? '') : '';
}

/** The column choice of one field, from a file that was looked at; null while no file was. */
export function columnChoice(fieldKey: string, columns: Record<string, string> | undefined, file: LookedAtFile | null | undefined): ColumnChoice | null {
    if (!file) return null;
    const names = [...new Set((file.header || []).filter((h) => typeof h === 'string' && h.trim() !== ''))];
    if (!names.length) return null;
    const set = columns || {};
    const value = set[fieldKey] || '';
    const auto = value ? null : ownColumn(fieldKey, set, file);
    return {
        value,
        auto,
        options: value && !names.includes(value) ? [value, ...names] : names,
        example: firstValue(file, value || auto),
    };
}

/**
 * The rows of the looked-at file by field key, through the column each importable field
 * takes (the set column, else its own): what "Split a column" previews on.
 */
export function fileRowsByField(table: ModelTable | null | undefined, columns: Record<string, string> | undefined, file: LookedAtFile | null | undefined): Array<Record<string, string>> {
    if (!file?.rows?.length) return [];
    const header = file.header || [];
    const taken: Array<[string, number]> = [];
    for (const f of importableFields(table)) {
        const choice = columnChoice(f.key as string, columns, file);
        const at = header.indexOf(choice?.value || choice?.auto || '');
        if (at >= 0) taken.push([f.key as string, at]);
    }
    return file.rows.map((cells) => Object.fromEntries(taken.map(([fieldKey, at]) => [fieldKey, String(cells[at] ?? '')])));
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
