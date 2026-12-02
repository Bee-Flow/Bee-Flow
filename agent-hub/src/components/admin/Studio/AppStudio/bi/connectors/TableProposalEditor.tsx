import { Table2 } from 'lucide-react';
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { ModelTable } from '../../tables/tablesManagerModel';
import { INPUT, LABEL } from './connectorModel';
import { draftFromSample, kindLabel, kindsFor, tableFromDraft } from './mailboxFileSample';
import type { ColumnKind, DraftColumn, FileSample, TableDraft } from './mailboxFileSample';

interface TableProposalEditorProps {
    sample: FileSample;
    tables: ModelTable[];
    onConfirm: (table: ModelTable, columns: Record<string, string>) => void;
    onCancel: () => void;
    disabled?: boolean;
}

function ColumnRow({ column, sample, onChange, disabled }: { column: DraftColumn; sample: FileSample; onChange: (next: DraftColumn) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    const example = sample.columns?.find((c) => c.key === column.key)?.samples?.[0];
    return (
        <tr className="border-t border-[var(--border-default)]">
            <td className="px-1.5 py-1">
                <input type="checkbox" checked={column.include} disabled={disabled} onChange={(e) => onChange({ ...column, include: e.target.checked })}
                    aria-label={t('studio_mail_import.use_column', 'Use the column {column}', { column: column.header })} />
            </td>
            <td className="px-1.5 py-1 text-xs text-[var(--text-secondary)]">
                <span className="block text-[var(--text-primary)]">{column.header}</span>
                {example ? <span className="block truncate text-[var(--text-tertiary)]">{example}</span> : null}
            </td>
            <td className="px-1.5 py-1">
                <input className={INPUT} value={column.name} disabled={disabled || !column.include} onChange={(e) => onChange({ ...column, name: e.target.value })}
                    aria-label={t('studio_mail_import.field_name_for', 'Field name for {column}', { column: column.header })} />
            </td>
            <td className="px-1.5 py-1">
                <select className={INPUT} value={column.kind} disabled={disabled || !column.include} onChange={(e) => onChange({ ...column, kind: e.target.value as ColumnKind })}
                    aria-label={t('studio_mail_import.type_of', 'Type of {column}', { column: column.header })}>
                    {kindsFor(column, sample).map((k) => <option key={k} value={k}>{kindLabel(k, t)}</option>)}
                </select>
            </td>
        </tr>
    );
}

/**
 * "Create a table from this file": the table the file proposes (a name, one field per column with
 * its detected type), for the person to rename, retype or leave columns out of before it is made.
 */
export default function TableProposalEditor({ sample, tables, onConfirm, onCancel, disabled }: TableProposalEditorProps) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState<TableDraft>(() => draftFromSample(sample));
    const setColumn = (i: number, next: DraftColumn) => setDraft({ ...draft, columns: draft.columns.map((c, j) => (j === i ? next : c)) });
    const none = !draft.columns.some((c) => c.include);
    const confirm = () => { const { table, columns } = tableFromDraft(draft, sample, tables); onConfirm(table, columns); };
    return (
        <div className="flex flex-col gap-2 rounded-md border border-[var(--border-default)] p-2">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('studio_mail_import.new_table_name', 'Name of the new table')}</span>
                <input className={INPUT} value={draft.name} disabled={disabled} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                    <thead>
                        <tr>
                            <th className="px-1.5 py-1" />
                            <th className="px-1.5 py-1 font-medium text-[var(--text-secondary)]">{t('studio_mail_import.col_in_file', 'Column in the file')}</th>
                            <th className="px-1.5 py-1 font-medium text-[var(--text-secondary)]">{t('studio_mail_import.col_field', 'Field')}</th>
                            <th className="px-1.5 py-1 font-medium text-[var(--text-secondary)]">{t('studio_mail_import.col_type', 'Type')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {draft.columns.map((c, i) => <ColumnRow key={c.key} column={c} sample={sample} onChange={(next) => setColumn(i, next)} disabled={disabled} />)}
                    </tbody>
                </table>
            </div>
            <p className="text-xs text-[var(--text-tertiary)]">
                {t('studio_mail_import.types_hint', 'The types come from the values in the file. A value that does not fit its type stays empty when the rows are imported.')}
            </p>
            <div className="flex items-center gap-2">
                <button type="button" onClick={confirm} disabled={disabled || none}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-50">
                    <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('studio_mail_import.create_table', 'Create table')}
                </button>
                <button type="button" onClick={onCancel} className="text-xs text-[var(--text-secondary)]">
                    {t('studio_mail_import.cancel', 'Cancel')}
                </button>
            </div>
        </div>
    );
}
