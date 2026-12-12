/** Keep the rows where one or more conditions hold, each on a column of the step before. */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import Labeled from '../../Labeled';
import { FILTER_OPS, opText, opWithoutValue } from '../../models/modelTablesModel';
import type { Clause, StepDraft } from '../stepModel';
import { ColumnSelect, ROW, type SettingsProps } from './parts';

type Draft = Extract<StepDraft, { kind: 'filter' }>;

function ClauseRow({ clause, columns, disabled, onChange, onRemove }: { clause: Clause; columns: SettingsProps<Draft>['columns']; disabled?: boolean; onChange: (patch: Partial<Clause>) => void; onRemove: (() => void) | null }) {
    const { t } = useTranslation();
    const numeric = columns.find((c) => c.key === clause.field)?.type === 'number';
    return (
        <div className={ROW}>
            <ColumnSelect label={t('studio_warehouse.filter.field', 'Column')} value={clause.field} columns={columns} disabled={disabled} onChange={(field) => onChange({ field })} />
            <Labeled label={t('studio_warehouse.filter.op', 'Condition')}>
                {(id) => (
                    <Select id={id} value={clause.op} disabled={disabled} onChange={(e) => onChange({ op: e.target.value })}>
                        {FILTER_OPS.map((o) => <option key={o} value={o}>{opText(o, t)}</option>)}
                    </Select>
                )}
            </Labeled>
            {opWithoutValue(clause.op) ? null : (
                <Labeled label={t('studio_warehouse.filter.value', 'Value')}>
                    {(id) => <TextField id={id} value={clause.value} disabled={disabled} inputMode={numeric ? 'decimal' : undefined} onChange={(e) => onChange({ value: e.target.value })} />}
                </Labeled>
            )}
            {onRemove ? <Button size="sm" variant="ghost" disabled={disabled} onClick={onRemove}>{t('studio_query.filter.remove', 'Remove this condition')}</Button> : null}
        </div>
    );
}

export default function FilterSettings({ draft, onChange, columns, disabled }: SettingsProps<Draft>) {
    const { t } = useTranslation();
    const set = (i: number, patch: Partial<Clause>) => onChange({ ...draft, clauses: draft.clauses.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
    return (
        <div className="flex flex-col gap-2">
            {draft.clauses.length > 1 ? (
                <Labeled label={t('studio_query.filter.match', 'Keep a row when')}>
                    {(id) => (
                        <Select id={id} value={draft.match} disabled={disabled} onChange={(e) => onChange({ ...draft, match: e.target.value === 'any' ? 'any' : 'all' })}>
                            <option value="all">{t('studio_query.filter.match_all', 'all of these hold')}</option>
                            <option value="any">{t('studio_query.filter.match_any', 'one of these holds')}</option>
                        </Select>
                    )}
                </Labeled>
            ) : null}
            {draft.clauses.map((c, i) => (
                <ClauseRow key={i} clause={c} columns={columns} disabled={disabled} onChange={(patch) => set(i, patch)}
                    onRemove={draft.clauses.length > 1 ? () => onChange({ ...draft, clauses: draft.clauses.filter((_x, j) => j !== i) }) : null} />
            ))}
            <div><Button size="sm" variant="ghost" disabled={disabled || !columns.length} onClick={() => onChange({ ...draft, clauses: [...draft.clauses, { field: columns[0]?.key ?? '', op: 'eq', value: '' }] })}>{t('studio_query.filter.another', 'Add another condition')}</Button></div>
        </div>
    );
}
