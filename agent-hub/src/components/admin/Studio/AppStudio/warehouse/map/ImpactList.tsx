/**
 * What a change to the data breaks downstream, as a list a person reads before saving it: the model
 * tables whose steps stop working (they keep their rows from before until they are fixed), the ones
 * that follow those, the screens that show what goes, the measures that read a column, and the other
 * parts that read it
 * (server: appStudio/warehouse/modelGraph.mts impactOf). `ImpactConfirm` asks before the save.
 */
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useTranslation from '@/hooks/useTranslation';
import type { ImpactItem } from '@/api/studioWarehouseModels';

type T = ReturnType<typeof useTranslation>['t'];

function lineOf(item: ImpactItem, t: T): string {
    if (item.kind === 'screen') return t('studio_warehouse.impact.screen', 'The screen "{name}" shows it', { name: item.name });
    if (item.kind === 'reader') return item.text;
    if (item.kind === 'measure') return t('studio_warehouse.impact.measure', 'The measure "{name}" reads it', { name: item.name });
    return item.why === 'breaks'
        ? t('studio_warehouse.impact.breaks', 'The model table "{name}" stops refreshing (it keeps its rows from before)', { name: item.name })
        : t('studio_warehouse.impact.follows', 'The model table "{name}" reads that one and stays as it is until then', { name: item.name });
}

export function ImpactList({ items }: { items: ImpactItem[] }) {
    const { t } = useTranslation();
    if (!items.length) return <p className="text-xs text-[var(--text-tertiary)]">{t('studio_warehouse.impact.none', 'Nothing else in the app uses this.')}</p>;
    return (
        <ul className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]" data-testid="impact-list">
            {items.map((item, i) => <li key={`${item.kind}-${i}`}>· {lineOf(item, t)}</li>)}
        </ul>
    );
}

export interface ImpactConfirmProps {
    items: ImpactItem[] | null;
    onCancel: () => void;
    onConfirm: () => void;
}

/** Before steps that drop or rename fields other parts use are saved: the list, and the owner's choice. */
export function ImpactConfirm({ items, onCancel, onConfirm }: ImpactConfirmProps) {
    const { t } = useTranslation();
    return (
        <ConfirmDialog open={!!items} onCancel={onCancel} onConfirm={onConfirm}
            title={t('studio_warehouse.impact.title', 'These steps drop or rename fields that are in use')}
            description={items ? (
                <span className="flex flex-col gap-2">
                    <span>{t('studio_warehouse.impact.intro', 'After saving:')}</span>
                    <ImpactList items={items} />
                </span>
            ) : ''}
            confirmLabel={t('studio_warehouse.impact.save_anyway', 'Save anyway')} cancelLabel={t('studio_warehouse.create.cancel', 'Cancel')} />
    );
}
