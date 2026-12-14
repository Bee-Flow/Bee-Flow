/** Two steps that make columns: month columns turned into rows, and a new column with conditions. */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import Labeled from '../../Labeled';
import { yearOk } from '../columnStepModel';
import type { StepDraft } from '../stepModel';
import { ColumnChecks, ROW, type SettingsProps } from './parts';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

type UnpivotDraft = Extract<StepDraft, { kind: 'unpivot' }>;

export function UnpivotSettings({ draft, onChange, columns, disabled }: SettingsProps<UnpivotDraft>) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2">
            <ColumnChecks label={t('studio_query.unpivot.columns', 'Columns to turn into rows')} value={draft.columns} columns={columns} disabled={disabled} onChange={(keys) => onChange({ ...draft, columns: keys })} />
            <div className={ROW}>
                <Labeled label={t('studio_query.unpivot.name', 'Name of the column that says which column it was')}>
                    {(id) => <TextField id={id} value={draft.name} disabled={disabled} onChange={(e) => onChange({ ...draft, name: e.target.value })} />}
                </Labeled>
                <Labeled label={t('studio_query.unpivot.value', 'Name of the column with the value')}>
                    {(id) => <TextField id={id} value={draft.value} disabled={disabled} onChange={(e) => onChange({ ...draft, value: e.target.value })} />}
                </Labeled>
                <Labeled label={t('studio_query.unpivot.year', 'Year of the months (optional)')}>
                    {(id) => <TextField id={id} value={draft.year} inputMode="numeric" disabled={disabled} onChange={(e) => onChange({ ...draft, year: e.target.value })} />}
                </Labeled>
            </div>
            {yearOk(draft.year) ? null : <p className={MUTED} role="status">{t('studio_query.unpivot.bad_year', 'Type a whole year, such as 2026, or leave it empty.')}</p>}
            <p className={MUTED}>{t('studio_query.unpivot.hint', 'Every row becomes one row per chosen column. With a year, each column is a month (jan … dec) and becomes the first day of that month.')}</p>
        </div>
    );
}

type ConditionalDraft = Extract<StepDraft, { kind: 'conditional' }>;
type Case = ConditionalDraft['cases'][number];

export function ConditionalSettings({ draft, onChange, columns, disabled }: SettingsProps<ConditionalDraft>) {
    const { t } = useTranslation();
    const set = (i: number, patch: Partial<Case>) => onChange({ ...draft, cases: draft.cases.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
    return (
        <div className="flex flex-col gap-2">
            <Labeled label={t('studio_warehouse.derive.name', 'Name of the new column')}>
                {(id) => <TextField id={id} value={draft.name} disabled={disabled} onChange={(e) => onChange({ ...draft, name: e.target.value })} />}
            </Labeled>
            {draft.cases.map((c, i) => (
                <div key={i} className={ROW}>
                    <Labeled label={t('studio_query.conditional.when', 'When')}>
                        {(id) => <TextField id={id} value={c.when} disabled={disabled} onChange={(e) => set(i, { when: e.target.value })} />}
                    </Labeled>
                    <Labeled label={t('studio_query.conditional.then', 'The value is')}>
                        {(id) => <TextField id={id} value={c.then} disabled={disabled} onChange={(e) => set(i, { then: e.target.value })} />}
                    </Labeled>
                    {draft.cases.length > 1 ? <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, cases: draft.cases.filter((_x, j) => j !== i) })}>{t('studio_query.conditional.remove', 'Remove this condition')}</Button> : null}
                </div>
            ))}
            <div><Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, cases: [...draft.cases, { when: '', then: '' }] })}>{t('studio_query.conditional.another', 'Add a condition')}</Button></div>
            <Labeled label={t('studio_query.conditional.else', 'Else the value is (optional)')}>
                {(id) => <TextField id={id} value={draft.otherwise} disabled={disabled} onChange={(e) => onChange({ ...draft, otherwise: e.target.value })} />}
            </Labeled>
            <p className={MUTED}>{t('studio_query.conditional.hint', "For example: when amount >= 10000 the value is 'Large', else 'Small'. A text goes between single quotes.")}</p>
            <p className={MUTED}>{t('studio_query.derive.columns', 'Columns you can use: {names}', { names: columns.map((c) => c.key).join(', ') })}</p>
        </div>
    );
}
