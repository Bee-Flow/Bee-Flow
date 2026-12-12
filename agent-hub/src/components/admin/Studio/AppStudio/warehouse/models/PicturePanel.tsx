/**
 * The Pictures panel of a model table: keep a picture of this table every day, week or month, in a
 * new model table that gets its rows once per period (stock per product per month, open invoices per
 * week). A rerun within a period takes the picture again; earlier periods stay as they were taken. A
 * sum over the pictures takes the last one of each period, never all of them added up. On a table
 * that is itself a picture, the panel says so.
 */
import { useState } from 'react';
import type { ModelTableView } from '@/api/studioWarehouseModels';
import { timeApi, type PictureEvery, type TimeApi } from '@/api/studioWarehouseTime';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import Labeled from '../Labeled';
import { useModelChange } from './modelTableQueries';
import { pictureOf } from './timeModel';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

export interface PicturePanelProps {
    appId: string;
    table: ModelTableView;
    disabled?: boolean;
    /** Injectable for tests. */
    time?: TimeApi;
}

export default function PicturePanel({ appId, table, disabled = false, time = timeApi }: PicturePanelProps) {
    const { t } = useTranslation();
    const [every, setEvery] = useState<PictureEvery>('month');
    const make = useModelChange(appId, (e: PictureEvery) => time.makePicture(appId, table.id, { every: e }));
    const words: Record<PictureEvery, string> = {
        day: t('studio_time.picture.every_day', 'every day'),
        week: t('studio_time.picture.every_week', 'every week'),
        month: t('studio_time.picture.every_month', 'every month'),
    };
    const own = pictureOf(table);
    if (own) {
        return (
            <section className="flex flex-col gap-2" data-testid="picture-panel">
                <p className="text-sm text-[var(--text-secondary)]">{t('studio_time.picture.is_picture', 'This table keeps a picture {every}. A refresh takes the picture of this period again; earlier periods stay as they were taken.', { every: words[own] })}</p>
                <p className={MUTED}>{t('studio_time.picture.sum_hint', 'A sum over it takes the last picture of each period, never the pictures added up.')}</p>
            </section>
        );
    }
    const onMake = () => make.mutate(every, {
        onSuccess: () => toast.success(t('studio_time.picture.made', 'A new table keeps the pictures. The first one is being taken.')),
        onError: (e) => toast.error(e instanceof Error ? e.message : t('studio_time.picture.failed', 'The pictures could not be set up.')),
    });
    return (
        <section className="flex flex-col gap-2" data-testid="picture-panel" aria-label={t('studio_time.tab', 'Pictures')}>
            <p className={MUTED}>{t('studio_time.picture.intro', 'Keep a picture of this table once per period in a new table, to see how a level such as stock or open invoices moved. A sum over the pictures takes the last one of each period, never all of them added up.')}</p>
            <div className="flex flex-wrap items-end gap-2">
                <Labeled label={t('studio_time.picture.every', 'Keep a picture')}>
                    {(id) => (
                        <Select id={id} value={every} disabled={disabled || make.isPending} onChange={(e) => setEvery(e.target.value as PictureEvery)}>
                            {(['day', 'week', 'month'] as const).map((e) => <option key={e} value={e}>{words[e]}</option>)}
                        </Select>
                    )}
                </Labeled>
                <Button size="sm" disabled={disabled} busy={make.isPending} onClick={onMake}>{t('studio_time.picture.make', 'Keep pictures')}</Button>
            </div>
        </section>
    );
}
