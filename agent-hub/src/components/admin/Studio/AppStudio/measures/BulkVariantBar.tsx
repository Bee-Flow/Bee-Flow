/**
 * Several measures selected in the list: switch one time variant on for all of them in one save
 * (timeVariantModel.switchOnForAll). A version follows its parent and a measure without a date is
 * left alone; the bar names them afterwards. An app without a calendar gets one in its own zone in
 * the same save.
 */
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import type { Measure, MeasureModel } from './measuresModel';
import { measuresOf } from './measuresModel';
import { TIME_VARIANTS, switchOnForAll, variantLabel } from './timeVariantModel';
import type { TimeVariant } from './timeVariantModel';
import useModelSave from './useModelSave';
import AckDialog from './AckDialog';

export interface BulkVariantBarProps {
    appId: string | null;
    selected: readonly string[];
    model: MeasureModel | null | undefined;
    definition?: unknown;
    disabled?: boolean;
    onDone: () => void;
}

export default function BulkVariantBar({ appId, selected, model, definition, disabled = false, onDone }: BulkVariantBarProps) {
    const { t } = useTranslation();
    const saver = useModelSave(appId);
    const [variant, setVariant] = useState<TimeVariant>('lastYear');
    const [skipped, setSkipped] = useState<string[]>([]);
    const nameOf = (key: string): string => measuresOf(model).find((m: Measure) => m.key === key)?.name || key;
    const apply = async () => {
        // What the list's model says now, with the old variant datasets folded in.
        const left = switchOnForAll(model ?? {}, selected, variant, definition).skipped;
        const ok = await saver.save((m) => switchOnForAll(m, selected, variant, definition, model).model);
        setSkipped(ok ? left : []);
        if (ok && !left.length) onDone();
    };
    return (
        <div className="flex flex-col gap-1 border-b border-[var(--border-default)] px-4 py-2" data-testid="bulk-variant-bar">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-[var(--text-primary)]">{t('studio_measures.bulk_selected', '{count} selected', { count: selected.length })}</span>
                <Select className="w-auto" value={variant} aria-label={t('studio_measures.bulk_variant', 'Time variant')} disabled={disabled} onChange={(e) => setVariant(e.target.value as TimeVariant)}>
                    {TIME_VARIANTS.map((v) => <option key={v} value={v}>{variantLabel(v, t)}</option>)}
                </Select>
                <Button size="sm" variant="primary" busy={saver.saving} disabled={disabled || !selected.length} onClick={() => { void apply(); }}>{t('studio_measures.bulk_switch_on', 'Switch on for all')}</Button>
                <Button size="sm" variant="ghost" onClick={onDone}>{t('studio_measures.cancel', 'Cancel')}</Button>
            </div>
            {skipped.length ? (
                <p className="text-xs text-[var(--ui-text-muted)]" data-testid="bulk-skipped">
                    {t('studio_measures.bulk_skipped', 'Left alone, as a version, a last value or a measure without a date: {names}', { names: skipped.map(nameOf).join(', ') })}
                </p>
            ) : null}
            {saver.error ? <p className="text-sm text-[var(--ui-danger)]" role="alert">{saver.error}</p> : null}
            <AckDialog lines={saver.ack} onConfirm={async () => { if (await saver.confirmAck()) onDone(); }} onCancel={saver.cancelAck} />
        </div>
    );
}
