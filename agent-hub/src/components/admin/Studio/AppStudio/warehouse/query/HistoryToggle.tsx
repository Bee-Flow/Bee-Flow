/**
 * "Keep history" of one column of a table of things, in its column panel: the table keeps the values
 * of now, a history next to it keeps what they were and from when to when, so a measure can split by
 * the value as it was then. Without a change date the history starts at the next refresh; with one,
 * that refresh fills it from the rows. Switching off the last column that keeps history removes the
 * history kept so far. Hidden for a table that is no table of things.
 */
import { useState } from 'react';
import type { ModelTablesApi } from '@/api/studioWarehouseModels';
import { timeApi, type TimeApi } from '@/api/studioWarehouseTime';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Select, Switch } from '@/ui/fields';
import Labeled from '../Labeled';
import { useModelChange, useModelTables } from '../models/modelTableQueries';
import { historyAfter, historyChoice } from '../models/timeModel';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

export interface HistoryToggleProps {
    api: ModelTablesApi;
    appId: string;
    tableId: string;
    column: string;
    /** Injectable for tests. */
    time?: TimeApi;
}

export default function HistoryToggle({ api, appId, tableId, column, time = timeApi }: HistoryToggleProps) {
    const { t } = useTranslation();
    const table = useModelTables(api, appId).data?.tables.find((x) => x.id === tableId);
    const choice = table ? historyChoice(table, column) : null;
    const [changedOn, setChangedOn] = useState<string | null>(null);
    const save = useModelChange(appId, (input: { columns: string[]; changedOn: string | null }) => time.setHistory(appId, tableId, input));
    if (!table || !choice) return null;
    if (!choice.can) return choice.why === 'not_things' ? null : <p className={MUTED}>{t('studio_time.history.key', 'This column says which thing a row is, so it never changes and keeps no history.')}</p>;
    const date = changedOn ?? choice.changedOn;
    // Switching off the only column that keeps history removes the history table.
    const last = choice.on && historyAfter(table, column, false, date).columns.length === 0;
    const offDone = last
        ? t('studio_time.history.off_removed', 'History is no longer kept, and the history kept so far is removed.')
        : t('studio_time.history.off_done', 'History is no longer kept for this column.');
    const onToggle = (on: boolean) => save.mutate(historyAfter(table, column, on, date), {
        onSuccess: () => toast.success(on ? t('studio_time.history.on_done', 'History is kept from the next refresh.') : offDone),
        onError: (e) => toast.error(e instanceof Error ? e.message : t('studio_time.history.failed', 'The history setting could not be saved.')),
    });
    return (
        <div className="flex flex-col gap-1.5" data-testid="history-toggle">
            <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-primary)]">{t('studio_time.history.label', 'Keep history')}</span>
                <Switch checked={choice.on} disabled={save.isPending} label={t('studio_time.history.label', 'Keep history')} onChange={onToggle} />
            </div>
            <p className={MUTED}>{t('studio_time.history.hint', 'Keeps what this column was and from when to when, so a measure can count by the value as it was at the time.')}</p>
            {last ? <p className={MUTED} data-testid="history-off-removes">{t('studio_time.history.off_removes', 'No other column keeps history: switching this off removes the history kept so far.')}</p> : null}
            {choice.dates.length ? (
                <Labeled label={t('studio_time.history.changed_on', 'Changed on (optional)')}>
                    {(id) => (
                        <Select id={id} value={date ?? ''} disabled={save.isPending || choice.on} onChange={(e) => setChangedOn(e.target.value || null)}>
                            <option value="">{t('studio_time.history.no_date', 'No date: start at the next refresh')}</option>
                            {choice.dates.map((d) => <option key={d} value={d}>{d}</option>)}
                        </Select>
                    )}
                </Labeled>
            ) : null}
            <p className={MUTED}>{date
                ? t('studio_time.history.backfill', 'The next refresh fills the history from the rows, by {date}.', { date })
                : t('studio_time.history.from_now', 'History starts at the next refresh: what changed before is not known.')}</p>
        </div>
    );
}
