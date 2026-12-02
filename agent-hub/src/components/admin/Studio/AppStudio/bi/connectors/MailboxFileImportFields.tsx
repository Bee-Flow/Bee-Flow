import { FileSpreadsheet, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { postConnector } from '@/api/connectorHttp';
import useTranslation from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import type { ModelTable } from '../../tables/tablesManagerModel';
import MailboxImportLog from './MailboxImportLog';
import FileSamplePanel from './FileSamplePanel';
import { INPUT, LABEL, previewGrid, testFailureMessage } from './connectorModel';
import type { Connector } from './connectorModel';
import {
    IMPORT_FORMATS, importableFields, importTargetTables, sheetFromInput, textFields, withImportKey,
} from './mailboxFileImport';
import type { FileImportSetting, ImportFormat } from './mailboxFileImport';

type Patch = (p: Record<string, unknown>) => void;
type Update = (key: keyof FileImportSetting, value: unknown) => void;

interface PreviewFile {
    file: string;
    totalRows?: number;
    rows?: Record<string, unknown>[];
    ignoredColumns?: string[];
    missingColumns?: string[];
    problem?: { code: string; message: string };
}
interface PreviewAnswer { wouldImport?: number; alreadyImported?: number; files?: PreviewFile[]; notShown?: number }
type PreviewState = { status: 'running' } | { status: 'done'; answer: PreviewAnswer } | { status: 'error'; message: string } | null;

/** Which table, which files. */
function TargetFields({ connector, setting, tables, update, disabled }: { connector: Connector; setting: FileImportSetting; tables: ModelTable[]; update: Update; disabled?: boolean }) {
    const { t } = useTranslation();
    const types = setting.fileTypes || [];
    const toggleType = (f: ImportFormat) => update('fileTypes', types.includes(f) ? types.filter((x) => x !== f) : [...types, f]);
    return (
        <>
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_mail_import.table', 'Rows go into')}</span>
                <select className={INPUT} value={setting.tableId || ''} onChange={(e) => update('tableId', e.target.value)} disabled={disabled} aria-label={t('studio_mail_import.table', 'Rows go into')}>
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

function PreviewFileView({ file }: { file: PreviewFile }) {
    const { t } = useTranslation();
    const grid = previewGrid(file.rows || []);
    return (
        <div className="flex flex-col gap-1 rounded-md border border-[var(--border-default)] p-2">
            <span className="text-xs font-medium text-[var(--text-primary)]">{file.file}</span>
            {file.problem ? <span className="text-xs text-[var(--warning)]">{file.problem.message}</span> : (
                <>
                    <span className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.preview_rows', '{n} rows', { n: file.totalRows ?? 0 })}</span>
                    {grid.cells.length ? (
                        <table className="w-full text-left text-xs">
                            <thead><tr>{grid.columns.map((c) => <th key={c} className="px-1 py-0.5 font-medium text-[var(--text-secondary)]">{c}</th>)}</tr></thead>
                            <tbody>{grid.cells.map((row, i) => <tr key={i}>{grid.columns.map((c) => <td key={c} className="px-1 py-0.5 text-[var(--text-primary)]">{row[c]}</td>)}</tr>)}</tbody>
                        </table>
                    ) : null}
                    {file.ignoredColumns?.length ? <span className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.ignored', 'Ignored columns: {columns}', { columns: file.ignoredColumns.join(', ') })}</span> : null}
                    {file.missingColumns?.length ? <span className="text-xs text-[var(--warning)]">{t('studio_mail_import.missing', 'Not in the file: {columns}', { columns: file.missingColumns.join(', ') })}</span> : null}
                </>
            )}
        </div>
    );
}

function PreviewOutcome({ state }: { state: PreviewState }) {
    const { t } = useTranslation();
    if (!state || state.status === 'running') return null;
    if (state.status === 'error') return <p role="alert" className="text-xs text-[var(--warning)]">{state.message}</p>;
    const { answer } = state;
    if (!answer.wouldImport) return <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.preview_none', 'No attached files to import in the recent mail.')}</p>;
    return (
        <div className="flex flex-col gap-1.5">
            <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_mail_import.preview_summary', 'Files that would be imported: {n}. Already imported: {done}.', { n: answer.wouldImport, done: answer.alreadyImported ?? 0 })}
            </p>
            {(answer.files || []).map((f, i) => <PreviewFileView key={`${f.file}-${i}`} file={f} />)}
            {answer.notShown ? <p className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.preview_more', '{n} more not shown.', { n: answer.notShown })}</p> : null}
        </div>
    );
}

/** "Preview the import": what the next sync would add, from the last saved connector. Nothing is written. */
function ImportPreview({ connector, appId, disabled }: { connector: Connector; appId: string | null; disabled?: boolean }) {
    const { t } = useTranslation();
    const [state, setState] = useState<PreviewState>(null);
    const run = async () => {
        setState({ status: 'running' });
        try {
            const res = await postConnector(appId as string, connector.id, 'import-preview', '{}');
            const body = await res.json().catch(() => null);
            setState(res.ok ? { status: 'done', answer: body || {} } : { status: 'error', message: testFailureMessage(res.status, body, t) });
        } catch (e) {
            setState({ status: 'error', message: messageOf(e, t('studio_mail_import.preview_failed', 'The preview did not work.')) });
        }
    };
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-3">
                <button type="button" onClick={run} disabled={disabled || !appId || state?.status === 'running'}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] disabled:opacity-50">
                    {state?.status === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />}
                    {t('studio_mail_import.preview', 'Preview the import')}
                </button>
                <span className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.preview_hint', 'Reads the mailbox now and shows the rows the next sync would add. Nothing is written.')}</span>
            </div>
            <PreviewOutcome state={state} />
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
                    <TargetFields connector={connector} setting={setting} tables={tables} update={update} disabled={disabled} />
                    {table ? null : (
                        <p className="text-xs text-[var(--text-secondary)]">
                            {t('studio_mail_import.no_table_yet', 'Choose a table, or show the newest file and create a table from it. Until there is a table, no files are imported.')}
                        </p>
                    )}
                    <SheetFields setting={setting} update={update} disabled={disabled} />
                    <ColumnFields setting={setting} table={table} update={update} disabled={disabled} />
                    <FileSamplePanel connector={connector} setting={setting} table={table} tables={tables} appId={appId} saved={saved} onSave={onSave}
                        onSheet={(sheet) => update('sheet', sheet)} onCreateTable={onCreateTable} disabled={disabled} />
                    {saved && appId && table ? <MailboxImportLog appId={appId} connectorId={connector.id} /> : null}
                    {saved && table ? <ImportPreview connector={connector} appId={appId} disabled={disabled} /> : null}
                </>
            ) : null}
        </div>
    );
}
