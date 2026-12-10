import useTranslation from '@/hooks/useTranslation';
import { SCAN_FUNCTION_DOCS } from '@shared/expr/scan.mjs';

import type { ModelTable } from '../../tables/tablesManagerModel';
import { INPUT, LABEL } from './connectorModel';
import { fileRowsByField } from './mailboxFileImport';
import type { FileImportSetting, LookedAtFile } from './mailboxFileImport';
import type { SampleFilter } from './mailboxFileSample';
import { ROW_FILTER_EXAMPLE, filterSampleRows, rowFilterError } from './rowFilter';

/** Failed rows of the looked-at file the editor names, at most. */
const FAILED_SHOWN = 3;

interface RowFilterFieldsProps {
    setting: FileImportSetting;
    table: ModelTable | null;
    /** The file that was looked at; the filter is tried on its rows as it is typed. */
    file: LookedAtFile | null;
    onFilter: (text: string) => void;
    disabled?: boolean;
}

/** How many rows of the looked-at file pass, and the first ones the filter fails on. */
function SampleCount({ setting, table, file }: Pick<RowFilterFieldsProps, 'setting' | 'table' | 'file'>) {
    const { t } = useTranslation();
    const text = setting.rowFilter || '';
    if (!text.trim()) return null;
    // The file was shown with a filter: the server judged many more rows than are shown.
    if (file?.filter) return <ShownWithFilter text={text} filter={file.filter} />;
    if (!file?.rows?.length) {
        return <p className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.filter_no_sample', 'Show the newest file above to see which of its rows pass.')}</p>;
    }
    const outcomes = filterSampleRows(text, file.header || [], file.rows, fileRowsByField(table, setting.columns, file));
    if (!outcomes) return null;
    const kept = outcomes.filter((o) => o.kept).length;
    const failed = outcomes.map((o, i) => ({ row: i + 1, error: o.error })).filter((o) => o.error).slice(0, FAILED_SHOWN);
    return (
        <div className="flex flex-col gap-0.5" data-testid="row-filter-count">
            <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_mail_import.filter_count', '{kept} of the {n} rows shown of the newest file pass the filter; {out} are left out.', { kept, n: outcomes.length, out: outcomes.length - kept })}
            </p>
            {failed.map((f) => (
                <p key={f.row} className="text-xs text-[var(--warning)]">
                    {t('studio_mail_import.filter_row_failed', 'Row {row}: the filter fails here ({error}), so the row is left out.', { row: f.row, error: f.error })}
                </p>
            ))}
        </div>
    );
}

/** The server's count for a file shown with a filter; once the filter is changed, a nudge to show the file again. */
function ShownWithFilter({ text, filter }: { text: string; filter: SampleFilter }) {
    const { t } = useTranslation();
    if (filter.text !== text) {
        return <p className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.filter_changed', 'The filter changed: show the newest file again to see which of its rows pass.')}</p>;
    }
    if ('problem' in filter) return null;
    return (
        <div className="flex flex-col gap-0.5" data-testid="row-filter-count">
            <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_mail_import.filter_count_read', '{kept} of the first {n} rows of the newest file pass the filter; {out} are left out.', {
                    kept: filter.kept.toLocaleString(), n: filter.read.toLocaleString(), out: (filter.read - filter.kept).toLocaleString(),
                })}
            </p>
            {(filter.failures || []).slice(0, FAILED_SHOWN).map((f) => (
                <p key={f.row} className="text-xs text-[var(--warning)]">
                    {t('studio_mail_import.filter_row_failed', 'Row {row}: the filter fails here ({error}), so the row is left out.', { row: f.row, error: f.reason })}
                </p>
            ))}
        </div>
    );
}

/**
 * "Filter rows": a formula in the language of a split formula that decides per row of a file
 * whether it is imported. It is checked and tried on the rows of the looked-at file as it is typed.
 */
export default function MailboxRowFilterFields({ setting, table, file, onFilter, disabled }: RowFilterFieldsProps) {
    const { t } = useTranslation();
    const text = setting.rowFilter || '';
    const error = rowFilterError(text, t);
    return (
        <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_mail_import.filter_label', 'Only import rows for which this formula is true (optional)')}</span>
                <textarea className={`${INPUT} font-mono text-xs`} rows={3} value={text} spellCheck={false} disabled={disabled}
                    placeholder={ROW_FILTER_EXAMPLE} onChange={(e) => onFilter(e.target.value)} />
            </label>
            {error ? <p className="text-xs text-[var(--warning)]" data-testid="row-filter-error">{error}</p> : null}
            <p className="text-xs text-[var(--text-tertiary)]">
                {t('studio_mail_import.filter_help', 'row.Description reads a column of the file by its name (row["Net price"] for a name with spaces); fields.<field key> reads the value the field gets. Example: {example}', { example: ROW_FILTER_EXAMPLE })}
            </p>
            {error ? null : <SampleCount setting={setting} table={table} file={file} />}
            <details className="text-[11px] text-[var(--text-tertiary)]">
                <summary>{t('studio_derive.formula_functions', 'Functions for splitting text')}</summary>
                <ul className="list-disc pl-4 font-mono">{SCAN_FUNCTION_DOCS.map((d) => <li key={d.name}>{d.signature}</li>)}</ul>
            </details>
        </div>
    );
}
