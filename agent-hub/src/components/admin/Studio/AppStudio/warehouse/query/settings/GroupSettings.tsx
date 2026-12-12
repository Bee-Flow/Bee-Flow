/** Group the rows by one or more columns and calculate figures per group. */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import Labeled from '../../Labeled';
import { GROUP_FUNCTIONS, type Aggregate, type StepDraft } from '../stepModel';
import { ColumnChecks, ColumnSelect, ROW, type SettingsProps } from './parts';

type Draft = Extract<StepDraft, { kind: 'group' }>;

function functionText(fn: string, t: ReturnType<typeof useTranslation>['t']): string {
    const words: Record<string, string> = {
        sum: t('studio_query.fn_pick.sum', 'The total'), avg: t('studio_query.fn_pick.avg', 'The average'), min: t('studio_query.fn_pick.min', 'The smallest'),
        max: t('studio_query.fn_pick.max', 'The largest'), count: t('studio_query.fn_pick.count', 'The number of rows'), countDistinct: t('studio_query.fn_pick.countDistinct', 'The number of different values'),
    };
    return words[fn] ?? fn;
}

function AggregateRow({ agg, columns, disabled, onChange, onRemove }: { agg: Aggregate; columns: SettingsProps<Draft>['columns']; disabled?: boolean; onChange: (patch: Partial<Aggregate>) => void; onRemove: () => void }) {
    const { t } = useTranslation();
    return (
        <div className={ROW}>
            <Labeled label={t('studio_query.group.name', 'Name of the figure')}>
                {(id) => <TextField id={id} value={agg.name} disabled={disabled} onChange={(e) => onChange({ name: e.target.value })} />}
            </Labeled>
            <Labeled label={t('studio_query.group.fn', 'Calculate')}>
                {(id) => (
                    <Select id={id} value={agg.fn} disabled={disabled} onChange={(e) => onChange({ fn: e.target.value })}>
                        {GROUP_FUNCTIONS.map((f) => <option key={f} value={f}>{functionText(f, t)}</option>)}
                    </Select>
                )}
            </Labeled>
            {agg.fn === 'count' ? null : <ColumnSelect label={t('studio_query.group.column', 'Of this column')} value={agg.column} columns={columns} blank={t('studio_query.pick', 'Pick a column')} disabled={disabled} onChange={(column) => onChange({ column })} />}
            <Button size="sm" variant="ghost" disabled={disabled} onClick={onRemove}>{t('studio_query.group.remove', 'Remove this figure')}</Button>
        </div>
    );
}

export default function GroupSettings({ draft, onChange, columns, disabled }: SettingsProps<Draft>) {
    const { t } = useTranslation();
    const set = (i: number, patch: Partial<Aggregate>) => onChange({ ...draft, aggregates: draft.aggregates.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
    return (
        <div className="flex flex-col gap-2">
            <ColumnChecks label={t('studio_query.group.by', 'Group the rows by')} value={draft.by} columns={columns} disabled={disabled} onChange={(by) => onChange({ ...draft, by })} />
            {draft.aggregates.map((a, i) => (
                <AggregateRow key={i} agg={a} columns={columns} disabled={disabled} onChange={(patch) => set(i, patch)} onRemove={() => onChange({ ...draft, aggregates: draft.aggregates.filter((_x, j) => j !== i) })} />
            ))}
            <div><Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, aggregates: [...draft.aggregates, { name: '', fn: 'sum', column: '' }] })}>{t('studio_query.group.another', 'Add a figure')}</Button></div>
        </div>
    );
}
