/** A new column worked out over the rows around each row: a running total, a rank, the previous value or a share of the total. */
import useTranslation from '@/hooks/useTranslation';
import { Checkbox, Select, TextField } from '@/ui/fields';
import Labeled from '../../Labeled';
import { WINDOW_FNS, windowInputs, type WindowDraft, type WindowFn } from '../windowStepModel';
import { ColumnChecks, ColumnSelect, ROW, type SettingsProps } from './parts';

export default function WindowSettings({ draft, onChange, columns, disabled }: SettingsProps<WindowDraft>) {
    const { t } = useTranslation();
    const labels: Record<WindowFn, string> = {
        running_total: t('studio_time.window.running_total', 'Running total'),
        rank: t('studio_time.window.rank', 'Rank'),
        previous: t('studio_time.window.previous', 'Previous value'),
        share: t('studio_time.window.share', 'Share of the total'),
    };
    const show = windowInputs(draft.fn);
    const numbers = draft.fn === 'previous' ? columns : columns.filter((c) => c.type === 'number' || c.type === 'any');
    return (
        <div className="flex flex-col gap-2">
            <div className={ROW}>
                <Labeled label={t('studio_time.window.fn', 'What to work out')}>
                    {(id) => (
                        <Select id={id} value={draft.fn} disabled={disabled} onChange={(e) => onChange({ ...draft, fn: e.target.value as WindowFn })}>
                            {WINDOW_FNS.map((fn) => <option key={fn} value={fn}>{labels[fn]}</option>)}
                        </Select>
                    )}
                </Labeled>
                <Labeled label={t('studio_warehouse.derive.name', 'Name of the new column')}>
                    {(id) => <TextField id={id} value={draft.name} disabled={disabled} onChange={(e) => onChange({ ...draft, name: e.target.value })} />}
                </Labeled>
                {show.column ? <ColumnSelect label={t('studio_time.window.column', 'Of the column')} value={draft.column} columns={numbers} disabled={disabled} blank="" onChange={(column) => onChange({ ...draft, column })} /> : null}
            </div>
            {show.order ? (
                <div className={ROW}>
                    <ColumnSelect label={t('studio_time.window.order', 'In the order of')} value={draft.order} columns={columns} disabled={disabled} blank="" onChange={(order) => onChange({ ...draft, order })} />
                    <label className="flex items-center gap-1.5 text-sm text-[var(--text-primary)]">
                        <Checkbox checked={draft.desc} disabled={disabled} onChange={(e) => onChange({ ...draft, desc: e.target.checked })} />
                        {t('studio_time.window.desc', 'Highest first')}
                    </label>
                </div>
            ) : null}
            <ColumnChecks label={t('studio_time.window.partition', 'Count apart for each different')} value={draft.partition} columns={columns} disabled={disabled} onChange={(partition) => onChange({ ...draft, partition })} />
            <p className="text-xs text-[var(--text-tertiary)]">{t('studio_time.window.hint', 'The rows stay as they are: every row gets the new column. A table with this step is refreshed whole.')}</p>
        </div>
    );
}
