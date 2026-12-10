import { FileSpreadsheet, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { postConnector } from '@/api/connectorHttp';
import type { MailFileImportCounts } from '@/api/queries/mailFileImportLog';
import useTranslation from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { previewGrid, testFailureMessage } from './connectorModel';
import type { Connector } from './connectorModel';

interface PreviewFile {
    file: string;
    totalRows?: number;
    rows?: Record<string, unknown>[];
    ignoredColumns?: string[];
    missingColumns?: string[];
    counts?: MailFileImportCounts;
    /** With a row filter: of the rows it judged, how many passed (the rows shown are the first of those), and those it failed on. */
    filtered?: { read: number; kept: number };
    filterErrors?: number;
    problem?: { code: string; message: string };
}
interface PreviewAnswer { wouldImport?: number; alreadyImported?: number; files?: PreviewFile[]; notShown?: number; handled?: { file: string } }
type PreviewState = { status: 'running' } | { status: 'done'; answer: PreviewAnswer } | { status: 'error'; message: string } | null;

const num = (n: number | undefined): string => (Number(n) || 0).toLocaleString();

/** The rows shown: as they would land in the table (with a row filter, the first rows it keeps). */
function PreviewRows({ file }: { file: PreviewFile }) {
    const grid = previewGrid(file.rows || []);
    if (!grid.cells.length) return null;
    return (
        <table className="w-full text-left text-xs">
            <thead><tr>{grid.columns.map((col) => <th key={col} className="px-1 py-0.5 font-medium text-[var(--text-secondary)]">{col}</th>)}</tr></thead>
            <tbody>{grid.cells.map((row, i) => (
                <tr key={i} className="text-[var(--text-primary)]">
                    {grid.columns.map((col) => <td key={col} className="px-1 py-0.5">{row[col]}</td>)}
                </tr>
            ))}</tbody>
        </table>
    );
}

/** "12 of the first 1,000 rows read pass the filter", with the rows it failed on. */
function FilterLine({ file }: { file: PreviewFile }) {
    const { t } = useTranslation();
    const f = file.filtered;
    if (!f) return null;
    return (
        <span className="text-xs text-[var(--text-secondary)]">
            {t('studio_mail_import.preview_filter_read', '{kept} of the first {n} rows read pass the filter; the rows shown are the first of those.', { kept: num(f.kept), n: num(f.read) })}
            {file.filterErrors ? ` ${t('studio_mail_import.preview_filter_errors', 'The filter fails on {n} of them, which are left out.', { n: file.filterErrors })}` : ''}
        </span>
    );
}

function PreviewFileView({ file }: { file: PreviewFile }) {
    const { t } = useTranslation();
    const c = file.counts;
    return (
        <div className="flex flex-col gap-1 rounded-md border border-[var(--border-default)] p-2">
            <span className="text-xs font-medium text-[var(--text-primary)]">{file.file}</span>
            {file.problem ? <span className="text-xs text-[var(--warning)]">{file.problem.message}</span> : (
                <>
                    <span className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.preview_rows', '{n} rows', { n: file.totalRows ?? 0 })}</span>
                    {c ? (
                        <span className="text-xs text-[var(--text-secondary)]">
                            {t('studio_mail_import.preview_counts', 'If it were imported now: {inserted} new, {updated} updated, {unchanged} unchanged, {removed} removed.', {
                                inserted: num(c.inserted), updated: num(c.updated), unchanged: num(c.unchanged), removed: num(c.removed),
                            })}
                            {c.filtered ? ` ${t('studio_mail_import.log_count_filtered', '{n} rows left out by the filter', { n: num(c.filtered) })}.` : ''}
                        </span>
                    ) : null}
                    <FilterLine file={file} />
                    <PreviewRows file={file} />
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
    if (!answer.wouldImport) {
        if (answer.handled) {
            return <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.preview_handled_now', 'The next refresh adds nothing: the newest matching file, “{file}”, came with mail that was taken in before. To bring it in anyway, use “Import the newest file now”.', { file: answer.handled.file })}</p>;
        }
        return <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.preview_none', 'No attached files to import in the recent mail.')}</p>;
    }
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
export default function MailboxImportPreview({ connector, appId, disabled }: { connector: Connector; appId: string | null; disabled?: boolean }) {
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
