import useTranslation from '@/hooks/useTranslation';
import type { ModelTable } from '../../tables/tablesManagerModel';
import MailboxImportLog from './MailboxImportLog';
import MailboxImportKeyFields from './MailboxImportKeyFields';
import MailboxImportPreview from './MailboxImportPreview';
import FileSamplePanel from './FileSamplePanel';
import { INPUT, LABEL } from './connectorModel';
import type { Connector } from './connectorModel';
import {
    IMPORT_FORMATS, importableFields, importTargetTables, retargetImport, sheetFromInput, textFields, withImportKey,
} from './mailboxFileImport';
import type { FileImportSetting, ImportFormat } from './mailboxFileImport';

type Patch = (p: Record<string, unknown>) => void;
type Update = (key: keyof FileImportSetting, value: unknown) => void;

/** Which table, which files. */
function TargetFields({ connector, setting, tables, update, onTable, disabled }: { connector: Connector; setting: FileImportSetting; tables: ModelTable[]; update: Update; onTable: (tableId: string) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    const types = setting.fileTypes || [];
    const toggleType = (f: ImportFormat) => update('fileTypes', types.includes(f) ? types.filter((x) => x !== f) : [...types, f]);
    return (
        <>
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_mail_import.table', 'Rows go into')}</span>
                <select className={INPUT} value={setting.tableId || ''} onChange={(e) => onTable(e.target.value)} disabled={disabled} aria-label={t('studio_mail_import.table', 'Rows go into')}>
                    <option value="">{t('studio_mail_import.choose_table', 'Choose a table…')}</option>
                    {importTargetTables(connector, tables).map((tb) => <option key={tb.id} value={tb.id}>{tb.name || tb.key}</option>)}
                </select>
            </label>
            <fieldset className="flex flex-col gap-1">
                <legend className={LABEL}>{t('studio_mail_import.file_types', 'File types')}</legend>
                <div className="flex flex-wrap gap-3">
                    {IMPORT_FORMATS.map((f) => (
                        <label key={f} className="inline-flex items-center gap-1 text-sm text-[var(--text-primary)]">
                            <input type="checkbox" checked={types.includes(f)} onChange={() => toggleType(f)} disabled={disabled} />
                            .{f}
                        </label>
                    ))}
                </div>
                <span className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.file_types_hint', 'None ticked takes them all.')}</span>
            </fieldset>
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_mail_import.name_contains', 'Only files whose name contains (optional)')}</span>
                <input className={INPUT} value={setting.nameContains || ''} onChange={(e) => update('nameContains', e.target.value)} disabled={disabled} placeholder="order" />
            </label>
        </>
    );
}

/** Which worksheet, which row holds the column names. */
function SheetFields({ setting, update, disabled }: { setting: FileImportSetting; update: Update; disabled?: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_mail_import.sheet', 'Worksheet (name or number)')}</span>
                <input className={INPUT} value={setting.sheet === undefined ? '' : String(setting.sheet)} onChange={(e) => update('sheet', sheetFromInput(e.target.value))} disabled={disabled} placeholder={t('studio_mail_import.sheet_placeholder', 'the first')} />
            </label>
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_mail_import.header_row', 'Header row')}</span>
                <input
                    type="number" min={1} max={50} className={INPUT} value={setting.headerRow ?? ''} placeholder="1" disabled={disabled}
                    onChange={(e) => { const n = Number(e.target.value); update('headerRow', e.target.value === '' || !Number.isInteger(n) || n < 1 ? undefined : n); }}
                />
            </label>
        </div>
    );
}

/** Which column fills which field, and where the file name goes. */
function ColumnFields({ setting, table, update, disabled }: { setting: FileImportSetting; table: ModelTable | null; update: Update; disabled?: boolean }) {
    const { t } = useTranslation();
    const columns = setting.columns || {};
    const fields = importableFields(table);
    if (!table) return null;
    const setColumn = (key: string, value: string) => {
        const next: Record<string, string> = { ...columns };
        if (value.trim()) next[key] = value; else delete next[key];
        update('columns', next);
    };
    return (
        <div className="flex flex-col gap-1.5">
            <span className={LABEL}>{t('studio_mail_import.columns', 'Columns')}</span>
            {fields.map((f) => (
                <label key={f.key} className="grid grid-cols-2 items-center gap-2 text-sm text-[var(--text-primary)]">
                    <span>{f.name || f.key}</span>
                    <input className={INPUT} value={columns[f.key as string] || ''} onChange={(e) => setColumn(f.key as string, e.target.value)} disabled={disabled}
                        placeholder={t('studio_mail_import.same_name', 'same name')} aria-label={t('studio_mail_import.column_for', 'Column for {field}', { field: f.name || f.key || '' })} />
                </label>
            ))}
            <span className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.columns_hint', 'A field takes the column with the same name. Type another column name where the file calls it something else. Columns no field takes are ignored.')}</span>
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_mail_import.file_name_field', 'Write the file name into')}</span>
                <select className={INPUT} value={setting.fileNameField || ''} onChange={(e) => update('fileNameField', e.target.value)} disabled={disabled} aria-label={t('studio_mail_import.file_name_field', 'Write the file name into')}>
                    <option value="">{t('studio_mail_import.file_name_none', 'Nowhere')}</option>
                    {textFields(table).map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                </select>
            </label>
        </div>
    );
}

interface MailboxFileImportFieldsProps {
    connector: Connector;
    tables: ModelTable[];
    patch: Patch;
    disabled?: boolean;
    appId: string | null;
    saved?: boolean;
    /** Saves the draft; "Show the newest file" saves first (saveGate.ts). */
    onSave?: (() => unknown) | null;
    /** Adds a table made from an attached file and points the import at it. */
    onCreateTable?: ((table: ModelTable, columns: Record<string, string>) => void) | null;
}

/**
 * "Attached files to a table": the spreadsheets attached to new mail become rows of an
 * app table. Off by default; switching it on starts an empty setting the problem note
 * then asks to complete (the table).
 */
export default function MailboxFileImportFields({ connector, tables, patch, disabled, appId, saved, onSave, onCreateTable }: MailboxFileImportFieldsProps) {
    const { t } = useTranslation();
    const setting = (connector.fileImport || null) as FileImportSetting | null;
    const update: Update = (key, value) => patch({ fileImport: withImportKey(setting || {}, key, value) });
    const onTable = (tableId: string) => patch({ fileImport: retargetImport(setting || {}, tableId, tables.find((tb) => tb.id === tableId) || null) });
    const table = setting?.tableId ? tables.find((tb) => tb.id === setting.tableId) || null : null;
    return (
        <div className="flex flex-col gap-2 rounded-md border border-[var(--border-default)] p-2.5">
            <label className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <input type="checkbox" checked={!!setting} onChange={(e) => patch({ fileImport: e.target.checked ? {} : undefined })} disabled={disabled} />
                {t('studio_mail_import.enable', 'Import attached files into a table')}
            </label>
            <p className="text-xs text-[var(--text-tertiary)]">
                {t('studio_mail_import.hint', 'Excel, CSV, TSV or JSON files attached to new mail in this folder become rows of the table. Each mail is imported once; a file that cannot be read is skipped.')}
            </p>
            {setting ? (
                <>
                    <TargetFields connector={connector} setting={setting} tables={tables} update={update} onTable={onTable} disabled={disabled} />
                    {table ? null : (
                        <p className="text-xs text-[var(--text-secondary)]">
                            {t('studio_mail_import.no_table_yet', 'Choose a table, or show the newest file and create a table from it. Until there is a table, no files are imported.')}
                        </p>
                    )}
                    <SheetFields setting={setting} update={update} disabled={disabled} />
                    <ColumnFields setting={setting} table={table} update={update} disabled={disabled} />
                    <MailboxImportKeyFields setting={setting} table={table} update={update} disabled={disabled} />
                    <FileSamplePanel connector={connector} setting={setting} table={table} tables={tables} appId={appId} saved={saved} onSave={onSave}
                        onSheet={(sheet) => update('sheet', sheet)} onCreateTable={onCreateTable}
                        onUseKey={setting.matchOn?.length ? null : (field) => update('matchOn', [field])} disabled={disabled} />
                    {saved && appId && table ? <MailboxImportLog appId={appId} connectorId={connector.id} /> : null}
                    {saved && table ? <MailboxImportPreview connector={connector} appId={appId} disabled={disabled} /> : null}
                </>
            ) : null}
        </div>
    );
}
