/**
 * The removal of a measure from its panel. Before it is removed, the confirmation names what reads
 * it: the screens that show it or one of its saved variants, the actions that read it, and the
 * saved variants that go with it. While a calculation reads it the save would refuse the removal,
 * so the panel says which calculations to change first instead of offering it. Its saved variants
 * are datasets, which only the owner removes (`data_manage`): a builder does not remove a measure
 * that has them, and the panel says so.
 */
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useDatasets from '../bi/useDatasets';
import { useMayDo } from '../collab/buildRights';
import type { Measure, MeasureModel } from './measuresModel';
import { measureReaders, withoutMeasure } from './measureEdit';
import type { MeasureReaders } from './measureEdit';
import { variantsOf } from './variantModel';

type Save = (change: (m: MeasureModel) => MeasureModel) => Promise<boolean>;

/** What reads the measure, and its removal: the model save, then its saved variants. */
export function useMeasureRemoval(appId: string | null, measure: Measure | null, model: MeasureModel | null | undefined, definition: unknown, save: Save) {
    const { t } = useTranslation();
    const { datasets, deleteDataset } = useDatasets(appId);
    const [error, setError] = useState<string | null>(null);
    const readers = measure ? measureReaders(definition, model, measure.key, variantsOf(datasets, measure.key)) : null;
    // Its variants go with it, and removing them is the owner's.
    const ownerVariants = !useMayDo('data_manage') && !!readers?.variants.length;
    /** True once the measure and its variants are gone. */
    const remove = async (): Promise<boolean> => {
        const id = measure?.id;
        if (!id || !readers || !await save((m) => withoutMeasure(m, id))) return false;
        for (const v of readers.variants) {
            try { await deleteDataset(v.id); } catch (err) {
                setError(messageOf(err, t('studio_measures.remove_variant_failed', 'The measure is removed, but its variant "{name}" could not be removed.', { name: v.name })));
                return false;
            }
        }
        return true;
    };
    return { readers, remove, error, ownerVariants };
}

/** The sentence that says why the measure cannot be removed yet, or null when it can. */
export function BlockedRemoval({ readers, ownerVariants = false }: { readers: MeasureReaders | null; ownerVariants?: boolean }) {
    const { t } = useTranslation();
    if (ownerVariants && !readers?.calcs.length) {
        return (
            <p className="text-sm text-[var(--ui-text-muted)]" data-testid="measure-remove-blocked">
                {t('studio_measures.remove_owner_variants', 'Only the owner of the app removes this measure: its saved variants go with it.')}
            </p>
        );
    }
    if (!readers?.calcs.length) return null;
    return (
        <p className="text-sm text-[var(--ui-text-muted)]" data-testid="measure-remove-blocked">
            {t('studio_measures.remove_blocked_calcs', 'This measure cannot be removed while these calculations read it: {names}. Change or remove them first.', { names: readers.calcs.join(', ') })}
        </p>
    );
}

interface RemoveDialogProps { open: boolean; name: string; readers: MeasureReaders | null; onConfirm: () => Promise<void>; onCancel: () => void }

/** The confirmation of a removal: what shows or reads the measure, and the variants that go with it, by name. */
export function RemoveDialog({ open, name, readers, onConfirm, onCancel }: RemoveDialogProps) {
    const { t } = useTranslation();
    const r = readers ?? { screens: [], actions: [], calcs: [], variants: [] };
    const variantNames = r.variants.map((v) => v.name).filter(Boolean);
    const lines = [
        r.screens.length ? t('studio_measures.remove_used_screens', 'These screens show it and will show nothing in its place until you change them: {names}.', { names: r.screens.join(', ') }) : '',
        r.actions.length ? t('studio_measures.remove_used_actions', 'These actions read it and will stop working until you change them: {names}.', { names: r.actions.join(', ') }) : '',
        variantNames.length ? t('studio_measures.remove_variants_too', 'Its saved variants are removed with it: {names}.', { names: variantNames.join(', ') }) : '',
    ].filter(Boolean);
    return (
        <ConfirmDialog
            open={open}
            destructive
            title={t('studio_measures.remove_title', 'Remove the measure "{name}"?', { name })}
            description={lines.length ? lines.join(' ') : t('studio_measures.remove_unused', 'No screen of the app shows it.')}
            confirmLabel={t('studio_measures.remove', 'Remove')}
            cancelLabel={t('studio_measures.cancel', 'Cancel')}
            onConfirm={onConfirm}
            onCancel={onCancel}
        />
    );
}
