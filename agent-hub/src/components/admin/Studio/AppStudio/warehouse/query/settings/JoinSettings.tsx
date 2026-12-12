/** Choose a table, matching keys and only the extra columns that should reach this model. */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import Labeled from '../../Labeled';
import { JOIN_CARDINALITIES } from '../stepModel';
import { compatible, joinWith, MAX_JOIN_PAIRS, newFields, suggestedPair, type JoinDraft, type Pair } from '../joinModel';
import { ColumnChecks, ColumnSelect, TableSelect, type SettingsProps } from './parts';

type Props = SettingsProps<JoinDraft>;

function PairChoices({ draft, onChange, columns, rawTables, disabled }: Props) {
    const { t } = useTranslation();
    const fields = rawTables.find((r) => r.id === draft.table)?.fields ?? [];
    const setPair = (i: number, pair: Pair) => onChange({ ...draft, on: draft.on.map((p, j) => (j === i ? pair : p)) });
    const first = columns.find((col) => !draft.on.some(([key]) => key === col.key));
    const make = (key: string): Pair => {
        const col = columns.find((c) => c.key === key);
        return col ? suggestedPair(col, fields) : [key, ''];
    };
    return (
        <>
            {draft.on.map(([left, right], i) => {
                const col = columns.find((c) => c.key === left);
                const choices = fields.filter((f) => compatible(col, f));
                return (
                    <div className="studio-join-keys" key={i}>
                        <ColumnSelect label={t('studio_query.join.here', 'Column here')} value={left} columns={columns} disabled={disabled} onChange={(k) => setPair(i, make(k))} />
                        <ColumnSelect label={t('studio_query.join.there', 'Matches this column there')} value={right} columns={choices} blank={t('studio_query.pick', 'Pick a column')} disabled={disabled} onChange={(k) => setPair(i, [left, k])} />
                        {!choices.length && draft.table ? <p>{t('studio_workspace.noMatchType', 'No columns of this type. Change the data type or select another column.')}</p> : null}
                        {draft.on.length > 1 ? <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, on: draft.on.filter((_x, j) => j !== i) })}>{t('studio_query.join.remove', 'Remove this pair')}</Button> : null}
                    </div>
                );
            })}
            {first && draft.on.length < MAX_JOIN_PAIRS ? (
                <div><Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, on: [...draft.on, make(first.key)] })}>{t('studio_query.join.another', 'Match on another pair')}</Button></div>
            ) : null}
        </>
    );
}

function ExtraFields({ draft, onChange, columns, rawTables, disabled }: Props) {
    const { t } = useTranslation();
    const fields = rawTables.find((r) => r.id === draft.table)?.fields ?? [];
    const available = newFields(columns, fields);
    const duplicates = fields.filter((field) => !available.includes(field)).map((field) => field.key);
    const chosen = draft.fields ?? fields.map((f) => f.key);
    const repair = duplicates.some((key) => chosen.includes(key));
    return (
        <div className="flex flex-col gap-1">
            {available.length ? (
                <ColumnChecks label={t('studio_query.join.bring', 'Columns to bring')} value={chosen} columns={available} disabled={disabled}
                    onChange={(keys) => onChange({ ...draft, fields: keys })} />
            ) : null}
            {duplicates.length ? <p className="text-xs wrap-anywhere text-[var(--text-secondary)]">{t('studio_workspace.joinExisting', 'Already in this table · {keys}', { keys: duplicates.join(', ') })}</p> : null}
            {repair ? <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onChange({ ...draft, fields: chosen.filter((key) => !duplicates.includes(key)) })}>{t('studio_workspace.fixClashes', 'Skip duplicate columns')}</Button> : null}
        </div>
    );
}

export default function JoinSettings(props: Props) {
    const { t } = useTranslation();
    const { draft, onChange, columns, rawTables, disabled } = props;
    const changeTable = (table: string) => {
        const selected = rawTables.find((r) => r.id === table);
        if (selected) onChange(joinWith(draft, columns, selected));
    };
    const cardinalityText = (c: string) => (c === '1:1'
        ? t('studio_workspace.joinSingle', '1 : 1 · Both keys are unique')
        : t('studio_workspace.joinMany', 'N : 1 · Unique key on the right'));
    return (
        <div className="flex flex-col gap-2">
            <TableSelect label={t('studio_query.join.table', 'Add columns from')} value={draft.table} rawTables={rawTables} disabled={disabled} onChange={changeTable} />
            <PairChoices {...props} />
            <Labeled label={t('studio_query.join.how', 'How the rows match')}>
                {(id) => (
                    <Select id={id} value={draft.cardinality} disabled={disabled} onChange={(e) => onChange({ ...draft, cardinality: e.target.value })}>
                        {JOIN_CARDINALITIES.map((c) => <option key={c} value={c}>{cardinalityText(c)}</option>)}
                    </Select>
                )}
            </Labeled>
            <ExtraFields {...props} />
        </div>
    );
}
