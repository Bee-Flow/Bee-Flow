/** The two small steps: the rows of another table below these, and one row per key (the newest). */
import useTranslation from '@/hooks/useTranslation';
import type { StepDraft } from '../stepModel';
import { ColumnChecks, ColumnSelect, TableSelect, type SettingsProps } from './parts';

export function UnionSettings({ draft, onChange, rawTables, disabled }: SettingsProps<Extract<StepDraft, { kind: 'union' }>>) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2">
            <TableSelect label={t('studio_query.union.table', 'Add the rows of')} value={draft.table} rawTables={rawTables} disabled={disabled} onChange={(table) => onChange({ ...draft, table })} />
            <p className="text-xs text-[var(--text-tertiary)]">{t('studio_query.union.hint', 'The other table needs every column there is now, with the same type.')}</p>
        </div>
    );
}

export function DedupeSettings({ draft, onChange, columns, disabled }: SettingsProps<Extract<StepDraft, { kind: 'dedupe' }>>) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2">
            <ColumnChecks label={t('studio_query.dedupe.by', 'Keep one row for each different')} value={draft.by} columns={columns} disabled={disabled} onChange={(by) => onChange({ ...draft, by })} />
            <ColumnSelect label={t('studio_query.dedupe.latest', 'The one with the latest')} value={draft.latest} columns={columns} disabled={disabled} onChange={(latest) => onChange({ ...draft, latest })} />
        </div>
    );
}
