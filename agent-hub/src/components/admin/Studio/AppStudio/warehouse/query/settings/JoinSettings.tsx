/** Add the columns of another raw table, matched on one or more pairs of columns. */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import Labeled from '../../Labeled';
import { JOIN_CARDINALITIES, JOIN_ROWS, type StepDraft } from '../stepModel';
import { ColumnChecks, ColumnSelect, ROW, TableSelect, type SettingsProps } from './parts';

type Draft = Extract<StepDraft, { kind: 'join' }>;
type Pair = [string, string];

/** The four answers to "which rows do you want to keep?", in plain words. */
export function joinRowsText(rows: string, t: ReturnType<typeof useTranslation>['t']): string {
    const words: Record<string, string> = {
        all: t('studio_query.join.rows_all', 'All rows here; a row without a match gets empty columns'),
        matched: t('studio_query.join.rows_matched', 'Only the rows here with a match'),
        unmatched: t('studio_query.join.rows_unmatched', 'Only the rows here without a match (the list to repair)'),
        both: t('studio_query.join.rows_both', 'All rows here and all rows there'),
    };
    return words[rows] ?? rows;
}

function RowsChoice({ draft, onChange, disabled }: Pick<SettingsProps<Draft>, 'draft' | 'onChange' | 'disabled'>) {
    const { t } = useTranslation();
    return (
        <Labeled label={t('studio_query.join.rows', 'Which rows do you want to keep?')}>
            {(id) => (
                <Select id={id} value={draft.rows ?? 'all'} disabled={disabled} onChange={(e) => onChange({ ...draft, rows: e.target.value })}>
                    {JOIN_ROWS.map((r) => <option key={r} value={r}>{joinRowsText(r, t)}</option>)}
                </Select>
            )}
        </Labeled>
    );
}

export default function JoinSettings({ draft, onChange, columns, rawTables, disabled }: SettingsProps<Draft>) {
    const { t } = useTranslation();
    const theirs = rawTables.find((r) => r.id === draft.table)?.fields ?? [];
    const setPair = (i: number, pair: Pair) => onChange({ ...draft, on: draft.on.map((p, j) => (j === i ? pair : p)) });
    const cardinalityText = (c: string) => (c === '1:1'
        ? t('studio_query.join.one_one', 'Each row here matches at most one row there, and the other way round')
        : t('studio_query.join.many_one', 'Many rows here can match one row there'));
    return (
        <div className="flex flex-col gap-2">
            <TableSelect label={t('studio_query.join.table', 'Add columns from')} value={draft.table} rawTables={rawTables} disabled={disabled}
                onChange={(table) => onChange({ ...draft, table, on: draft.on.map((p): Pair => [p[0], '']), fields: null })} />
            {draft.on.map((p, i) => (
                <div key={i} className={ROW}>
                    <ColumnSelect label={t('studio_query.join.here', 'Column here')} value={p[0]} columns={columns} disabled={disabled} onChange={(k) => setPair(i, [k, p[1]])} />
                    <ColumnSelect label={t('studio_query.join.there', 'Matches this column there')} value={p[1]} columns={theirs} blank={t('studio_query.pick', 'Pick a column')} disabled={disabled} onChange={(k) => setPair(i, [p[0], k])} />
                    {draft.on.length > 1 ? <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, on: draft.on.filter((_x, j) => j !== i) })}>{t('studio_query.join.remove', 'Remove this pair')}</Button> : null}
                </div>
            ))}
            <div><Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, on: [...draft.on, [columns[0]?.key ?? '', '']] })}>{t('studio_query.join.another', 'Match on another pair')}</Button></div>
            <Labeled label={t('studio_query.join.how', 'How the rows match')}>
                {(id) => (
                    <Select id={id} value={draft.cardinality} disabled={disabled} onChange={(e) => onChange({ ...draft, cardinality: e.target.value })}>
                        {JOIN_CARDINALITIES.map((c) => <option key={c} value={c}>{cardinalityText(c)}</option>)}
                    </Select>
                )}
            </Labeled>
            <RowsChoice draft={draft} onChange={onChange} disabled={disabled} />
            <ColumnChecks label={t('studio_query.join.bring', 'Columns to bring')} value={draft.fields ?? theirs.map((f) => f.key)} columns={theirs} disabled={disabled}
                onChange={(keys) => onChange({ ...draft, fields: keys.length === theirs.length ? null : keys })} />
        </div>
    );
}
