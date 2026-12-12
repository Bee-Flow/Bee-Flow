import type { ReactNode } from 'react';
import Disclosure from '@/components/shared/Disclosure';
import useTranslation from '@/hooks/useTranslation';
import { useMayDo } from '../../collab/buildRights';
import type { ModelField, ModelTable } from '../../tables/tablesManagerModel';
import { deriveOf, derivedFieldKeys } from '../../tables/derive/deriveModel';
import type { OpenSplit } from '../../tables/derive/deriveModel';
import MailboxImportLog from './MailboxImportLog';
import MailboxImportKeyFields from './MailboxImportKeyFields';
import MailboxImportPreview from './MailboxImportPreview';
import MailboxRowFilterFields from './MailboxRowFilterFields';
import FileSamplePanel, { useFileSample } from './FileSamplePanel';
import { INPUT, LABEL } from './connectorModel';
import type { Connector } from './connectorModel';
import {
    IMPORT_FORMATS, columnChoice, fileRowsByField, importableFields, importTargetTables, retargetImport, sheetFromInput, textFields, withImportKey,
} from './mailboxFileImport';
import type { FileImportSetting, ImportFormat, LookedAtFile } from './mailboxFileImport';

type Patch = (p: Record<string, unknown>) => void;
type Update = (key: keyof FileImportSetting, value: unknown) => void;

/** One numbered step of setting the import up. */
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
    return (
        <section className="flex flex-col gap-2 border-t border-[var(--border-default)] pt-3">
            <h4 className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <span aria-hidden="true" className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--border-default)] text-xs text-[var(--text-secondary)]">{n}</span>
                {title}
            </h4>
            {children}
        </section>
    );
}

/** Which files: the types, and a piece of the name. */
function FileFilterFields({ setting, update, disabled }: { setting: FileImportSetting; update: Update; disabled?: boolean }) {
    const { t } = useTranslation();
    const types = setting.fileTypes || [];
    const toggleType = (f: ImportFormat) => update('fileTypes', types.includes(f) ? types.filter((x) => x !== f) : [...types, f]);
    return (
        <div className="grid grid-cols-2 gap-2">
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
        </div>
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

interface ColumnRowProps {
    field: ModelField;
    columns: Record<string, string>;
    /** The file that was looked at; its columns become the choices. */
    file: LookedAtFile | null;
    onColumn: (key: string, value: string) => void;
    /** Opens "Split a column" on this field; left out when nothing can open it. */
    onSplit?: ((key: string) => void) | null;
    disabled?: boolean;
}

/** "Split…": the small action that turns this column into derived fields. */
function SplitButton({ field, onSplit, disabled }: { field: ModelField; onSplit: (key: string) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    const key = field.key as string;
    return (
        <button type="button" onClick={() => onSplit(key)} disabled={disabled}
            className="shrink-0 rounded px-1.5 py-0.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
            aria-label={t('studio_derive.split_field', 'Split {field}…', { field: field.name || key })}>
            {t('studio_derive.split_short', 'Split…')}
        </button>
    );
}

/** One field: the column it takes. A list of the file's columns once a file was looked at, else typed. */
function ColumnRow({ field, columns, file, onColumn, onSplit, disabled }: ColumnRowProps) {
    const { t } = useTranslation();
    const key = field.key as string;
    const label = t('studio_mail_import.column_for', 'Column for {field}', { field: field.name || key });
    const choice = columnChoice(key, columns, file);
    const split = onSplit ? <SplitButton field={field} onSplit={onSplit} disabled={disabled} /> : null;
    if (!choice) {
        return (
            <div className="flex items-center gap-2">
                <label className="grid flex-1 grid-cols-2 items-center gap-2 text-sm text-[var(--text-primary)]">
                    <span>{field.name || key}</span>
                    <input className={INPUT} value={columns[key] || ''} onChange={(e) => onColumn(key, e.target.value)} disabled={disabled}
                        placeholder={t('studio_mail_import.same_name', 'same name')} aria-label={label} />
                </label>
                {split}
            </div>
        );
    }
    const byItself = choice.auto
        ? t('studio_mail_import.column_auto', '{column} (same name)', { column: choice.auto })
        : t('studio_mail_import.column_empty', 'No column: stays empty');
    return (
        <div className="grid grid-cols-3 items-center gap-2 text-sm text-[var(--text-primary)]">
            <span>{field.name || key}</span>
            <select className={INPUT} value={choice.value} onChange={(e) => onColumn(key, e.target.value)} disabled={disabled} aria-label={label}>
                <option value="">{byItself}</option>
                {choice.options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
            <span className="flex min-w-0 items-center gap-1">
                <span className="min-w-0 flex-1 truncate text-xs text-[var(--text-tertiary)]" title={choice.example}>{choice.example}</span>
                {choice.value || choice.auto ? split : null}
            </span>
        </div>
    );
}

/** "3 derived fields: category, speeds, lights": what the table works out from the columns on import. */
function DerivedLine({ table }: { table: ModelTable }) {
    const { t } = useTranslation();
    const keys = derivedFieldKeys(deriveOf(table));
    if (!keys.length) return null;
    return (
        <span className="text-xs text-[var(--text-secondary)]">
            {keys.length === 1
                ? t('studio_derive.derived_one', '1 derived field: {fields}', { fields: keys[0] })
                : t('studio_derive.derived_many', '{n} derived fields: {fields}', { n: keys.length, fields: keys.join(', ') })}
        </span>
    );
}

interface ColumnFieldsProps {
    setting: FileImportSetting;
    table: ModelTable | null;
    file: LookedAtFile | null;
    update: Update;
    onSplit?: ((key: string) => void) | null;
    disabled?: boolean;
}

/** Which column fills which field, and where the file name goes. */
function ColumnFields({ setting, table, file, update, onSplit, disabled }: ColumnFieldsProps) {
    const { t } = useTranslation();
    const columns = setting.columns || {};
    if (!table) return null;
    const listed = !!file?.header?.length;
    const setColumn = (key: string, value: string) => {
        const next: Record<string, string> = { ...columns };
        if (value.trim()) next[key] = value; else delete next[key];
        update('columns', next);
    };
    return (
        <div className="flex flex-col gap-1.5">
            <span className={LABEL}>{t('studio_mail_import.columns', 'Columns')}</span>
            {listed ? (
                <div className="grid grid-cols-3 gap-2 text-xs text-[var(--text-tertiary)]">
                    <span>{t('studio_mail_import.col_field', 'Field')}</span>
                    <span>{t('studio_mail_import.col_in_file', 'Column in the file')}</span>
                    <span>{t('studio_mail_import.col_example', 'First value')}</span>
                </div>
            ) : null}
            {importableFields(table).map((f) => <ColumnRow key={f.key} field={f} columns={columns} file={file} onColumn={setColumn} onSplit={onSplit} disabled={disabled} />)}
            <DerivedLine table={table} />
            <span className="text-xs text-[var(--text-tertiary)]">
                {listed
                    ? t('studio_mail_import.columns_hint_listed', 'Columns of the file that no field takes are ignored.')
                    : t('studio_mail_import.columns_hint_typed', 'A field takes the column with the same name. Show the newest file above to pick the columns from a list.')}
            </span>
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

/** The table the rows go into. */
function TableField({ connector, setting, tables, onTable, disabled }: { connector: Connector; setting: FileImportSetting; tables: ModelTable[]; onTable: (tableId: string) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    return (
        <label className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_mail_import.table', 'Rows go into')}</span>
            <select className={INPUT} value={setting.tableId || ''} onChange={(e) => onTable(e.target.value)} disabled={disabled} aria-label={t('studio_mail_import.table', 'Rows go into')}>
                <option value="">{t('studio_mail_import.choose_table', 'Choose a table…')}</option>
                {importTargetTables(connector, tables).map((tb) => <option key={tb.id} value={tb.id}>{tb.name || tb.key}</option>)}
            </select>
        </label>
    );
}

interface StatusProps {
    connector: Connector;
    appId: string | null;
    saved?: boolean;
    disabled?: boolean;
}

/**
 * What the import did, and the two things a person does with it: import the newest file now, and
 * look at what the next refresh would do. Both read the saved connector, so unsaved changes say so
 * here in place of a list that would describe other settings.
 */
function ImportStatus({ connector, appId, saved, disabled }: StatusProps) {
    const { t } = useTranslation();
    if (!saved || !appId) {
        return <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.save_to_import', 'Save your changes to import files and to see what was imported.')}</p>;
    }
    return (
        <div className="flex flex-col gap-3">
            <MailboxImportLog appId={appId} connectorId={connector.id} />
            <MailboxImportPreview connector={connector} appId={appId} disabled={disabled} />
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
    /** Opens "Split a column" on the target table (the tables manager owns the wizard). */
    onSplitColumn?: OpenSplit | null;
}

interface StepsProps extends MailboxFileImportFieldsProps {
    setting: FileImportSetting;
    table: ModelTable | null;
}

/** The settings, in the order a person makes them: which files, the file itself, the table, which rows, a file that comes again. */
function ImportSteps({ connector, setting, table, tables, patch, disabled, appId, saved, onSave, onCreateTable, onSplitColumn }: StepsProps) {
    const { t } = useTranslation();
    const sample = useFileSample(connector, table, appId);
    const file = sample.state?.status === 'done' ? sample.state.sample : null;
    const update: Update = (key, value) => patch({ fileImport: withImportKey(setting, key, value) });
    const onTable = (tableId: string) => patch({ fileImport: retargetImport(setting, tableId, tables.find((tb) => tb.id === tableId) || null) });
    // Splitting a column runs the owner's derive routes (collab/buildRights.ts `data_manage`).
    const mayDerive = useMayDo('data_manage');
    const onSplit = onSplitColumn && table && mayDerive
        ? (from: string) => onSplitColumn({ tableId: table.id, from, rows: file ? fileRowsByField(table, setting.columns, file) : null })
        : null;
    return (
        <>
            <Step n={1} title={t('studio_mail_import.step_files', 'Which files')}>
                <FileFilterFields setting={setting} update={update} disabled={disabled} />
            </Step>
            <Step n={2} title={t('studio_mail_import.step_look', 'Look at the newest file')}>
                <FileSamplePanel connector={connector} setting={setting} table={table} tables={tables} appId={appId} saved={saved} onSave={onSave} sample={sample}
                    onSheet={(sheet) => update('sheet', sheet)} onHeaderRow={(row) => update('headerRow', row)} onCreateTable={onCreateTable}
                    onUseKey={setting.matchOn?.length ? null : (field) => update('matchOn', [field])} disabled={disabled} />
            </Step>
            <Step n={3} title={t('studio_mail_import.step_table', 'Where the rows go')}>
                <TableField connector={connector} setting={setting} tables={tables} onTable={onTable} disabled={disabled} />
                {table ? null : (
                    <p className="text-xs text-[var(--text-secondary)]">
                        {t('studio_mail_import.no_table_yet', 'Choose a table, or show the newest file and create a table from it. Until there is a table, no files are imported.')}
                    </p>
                )}
                <ColumnFields setting={setting} table={table} file={file} update={update} onSplit={onSplit} disabled={disabled} />
                <Disclosure title={t('studio_mail_import.sheet_disclosure', 'Another worksheet or header row')} defaultOpen={setting.sheet !== undefined || setting.headerRow !== undefined}>
                    <SheetFields setting={setting} update={update} disabled={disabled} />
                </Disclosure>
            </Step>
            <Step n={4} title={t('studio_mail_import.step_filter', 'Filter rows')}>
                <MailboxRowFilterFields setting={setting} table={table} file={file} onFilter={(text) => update('rowFilter', text.trim() ? text : undefined)} disabled={disabled} />
            </Step>
            {table ? (
                <Step n={5} title={t('studio_mail_import.repeat_title', 'When a file comes again')}>
                    <MailboxImportKeyFields setting={setting} table={table} onSetting={(next) => patch({ fileImport: next })} disabled={disabled} />
                </Step>
            ) : null}
        </>
    );
}

/**
 * "Attached files to a table": the spreadsheets attached to mail become rows of an app table. Off
 * by default; switching it on starts an empty setting. With a table chosen the card opens with
 * what the import did and the button that imports the newest file now; the settings follow as
 * numbered steps.
 */
export default function MailboxFileImportFields(props: MailboxFileImportFieldsProps) {
    const { connector, tables, patch, disabled, appId, saved } = props;
    const { t } = useTranslation();
    const setting = (connector.fileImport || null) as FileImportSetting | null;
    const table = setting?.tableId ? tables.find((tb) => tb.id === setting.tableId) || null : null;
    return (
        <div className="flex flex-col gap-3 rounded-md border border-[var(--border-default)] p-2.5">
            <div className="flex flex-col gap-1">
                <label className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                    <input type="checkbox" checked={!!setting} onChange={(e) => patch({ fileImport: e.target.checked ? {} : undefined })} disabled={disabled} />
                    {t('studio_mail_import.enable', 'Import attached files into a table')}
                </label>
                <p className="text-xs text-[var(--text-tertiary)]">
                    {t('studio_mail_import.intro', 'Excel, CSV, TSV or JSON files attached to mail in this folder become rows of a table. A file in new mail is imported by itself, once.')}
                </p>
            </div>
            {setting && table ? <ImportStatus connector={connector} appId={appId} saved={saved} disabled={disabled} /> : null}
            {setting ? <ImportSteps {...props} setting={setting} table={table} /> : null}
        </div>
    );
}
