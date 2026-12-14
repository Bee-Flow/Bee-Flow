/**
 * "Rebuild a period" in the Refreshes tab of a model table with a date field: the owner picks the field
 * and two days, sees how many rows that period holds now and would hold after, and confirms. The period's
 * rows are deleted and made again from the raw rows in one transaction; the other periods stay as they
 * are (server: appStudio/warehouse/periodRebuild.mts). Folded away: nobody needs it for a normal day.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { rebuildApi, type Period, type PeriodPreview, type RebuildApi } from '@/api/studioWarehouseRebuild';
import type { ModelTableView } from '@/api/studioWarehouseModels';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import { refusalText } from '../sourcesModel';
import { codeOf } from '../warehouseQueries';
import { useModelChange } from './modelTableQueries';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';

/** The refusals of a period, in the reader's language; any other through the shared sentence. */
const REFUSALS: Readonly<Record<string, string>> = {
    period_field: 'Choose a date field of this table to rebuild a period by.',
    period_range: 'The period runs from a date to the same or a later date.',
    table_not_filled: 'This model table has no rows yet: refresh it first.',
    refresh_busy: 'A refresh of this table is queued or running; rebuild the period once it is done.',
    held_waiting: 'New rows of this table wait for your decision; decide on them first.',
};

function refusal(e: unknown, t: T): string {
    const code = codeOf(e);
    return code && REFUSALS[code] ? t(`studio_refresh.refusal.${code}`, REFUSALS[code]) : refusalText(e, t);
}

export interface PeriodRebuildProps {
    appId: string;
    table: ModelTableView;
    disabled?: boolean;
    /** Injectable for tests. */
    api?: RebuildApi;
}

export default function PeriodRebuild({ appId, table, disabled = false, api = rebuildApi }: PeriodRebuildProps) {
    const { t, resolvedLocale } = useTranslation();
    const dateFields = table.fields.filter((f) => f.type === 'date' || f.type === 'datetime');
    const [period, setPeriod] = useState<Period>({ field: dateFields[0]?.key ?? '', from: '', to: '' });
    const [counted, setCounted] = useState<PeriodPreview | null>(null);
    const [asking, setAsking] = useState(false);
    const [refused, setRefused] = useState('');
    const { client } = useOptionalQueryClient();
    const preview = useMutation({ mutationFn: (p: Period) => api.preview(appId, table.id, p) }, client);
    const rebuild = useModelChange(appId, (p: Period) => api.rebuild(appId, table.id, p));
    if (!dateFields.length) return null;
    const change = (next: Partial<Period>) => { setPeriod({ ...period, ...next }); setCounted(null); setRefused(''); };
    const ready = !!period.field && !!period.from && !!period.to;
    const n = (v: number) => v.toLocaleString(resolvedLocale);
    const onCount = () => preview.mutate(period, { onSuccess: (c) => { setCounted(c); setRefused(''); }, onError: (e) => setRefused(refusal(e, t)) });
    const onConfirm = () => {
        setAsking(false);
        rebuild.mutate(period, {
            onSuccess: () => { toast.success(t('studio_refresh.rebuild.queued', 'The period is rebuilt in a moment. It shows here as a refresh.')); setCounted(null); },
            onError: (e) => setRefused(refusal(e, t)),
        });
    };
    return (
        <details className="flex flex-col gap-2 border-t pt-2 border-[var(--border-default)]" data-testid="period-rebuild">
            <summary className={`${MUTED} cursor-pointer`}>{t('studio_refresh.rebuild.title', 'Rebuild a period')}</summary>
            <p className={MUTED}>{t('studio_refresh.rebuild.intro', 'Deletes the rows of one period and makes them again from the raw rows. Rows outside the period stay as they are.')}</p>
            <label className="flex flex-col gap-1">
                <span className={MUTED}>{t('studio_refresh.rebuild.field', 'Date field')}</span>
                <Select value={period.field} disabled={disabled} onChange={(e) => change({ field: e.target.value })}>
                    {dateFields.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                </Select>
            </label>
            <div className="flex flex-wrap gap-2">
                <label className="flex flex-col gap-1">
                    <span className={MUTED}>{t('studio_refresh.rebuild.from', 'From')}</span>
                    <TextField type="date" value={period.from} disabled={disabled} onChange={(e) => change({ from: e.target.value })} />
                </label>
                <label className="flex flex-col gap-1">
                    <span className={MUTED}>{t('studio_refresh.rebuild.to', 'To')}</span>
                    <TextField type="date" value={period.to} disabled={disabled} onChange={(e) => change({ to: e.target.value })} />
                </label>
            </div>
            {counted ? (
                <p className="text-xs text-[var(--text-primary)]" data-testid="period-count">
                    {counted.rowsAfter === null
                        ? t('studio_refresh.rebuild.count_now', 'This period holds {now} rows now. How many it holds after shows once it is rebuilt.', { now: n(counted.rowsNow) })
                        : t('studio_refresh.rebuild.count', 'This period holds {now} rows now and {after} after the rebuild.', { now: n(counted.rowsNow), after: n(counted.rowsAfter) })}
                </p>
            ) : null}
            {refused ? <p role="alert" className="text-xs text-[var(--text-primary)]">{refused}</p> : null}
            <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={disabled || !ready} busy={preview.isPending} onClick={onCount}>{t('studio_refresh.rebuild.preview', 'Count the rows')}</Button>
                <Button size="sm" variant="primary" disabled={disabled || !counted} busy={rebuild.isPending} onClick={() => setAsking(true)}>{t('studio_refresh.rebuild.go', 'Rebuild this period')}</Button>
            </div>
            <ConfirmDialog open={asking} onCancel={() => setAsking(false)} onConfirm={onConfirm}
                title={t('studio_refresh.rebuild.confirm_title', 'Rebuild {from} to {to}?', { from: period.from, to: period.to })}
                description={counted ? t('studio_refresh.rebuild.confirm_body', 'The {now} rows of this period are deleted and made again from the raw rows. Rows outside the period stay as they are.', { now: n(counted.rowsNow) }) : ''}
                confirmLabel={t('studio_refresh.rebuild.confirm', 'Rebuild')} cancelLabel={t('studio_warehouse.create.cancel', 'Cancel')} />
        </details>
    );
}
