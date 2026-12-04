import type { TranslateFn } from '@/hooks/useTranslation';
import { presetFor } from '@/components/privacy/PiiSensitivityPicker';
import RiskNote from './RiskNote';

/**
 * The warning for an off-scale CUSTOM sensitivity.
 *
 * Only a custom value earns one. An older rule fired at >= 0.85 and < 0.45,
 * which are exactly the Low and High levels, so both offered choices scolded
 * the admin the moment they were picked. A named level is a decision; its
 * trade-off is already written under the scale.
 */
export default function ThresholdWarning({ value, t }: { value: number; t: TranslateFn }) {
    if (presetFor(value)) return null;
    const high = value >= 0.85;
    const low = value < 0.45;
    if (!high && !low) return null;

    // In the risk's tone: warning for "almost nothing is hidden", info for
    // "more is hidden". Drawn like the kit Banner, without its live role.
    return (
        <RiskNote tone={high ? 'warning' : 'info'}>
            {high
                ? t('admin.shield_pii_confidence_too_high_custom',
                    'At this setting almost nothing is hidden. Short messages usually score between 60% and 85%, so names, company names and addresses will get through.')
                : t('admin.shield_pii_confidence_too_low_custom',
                    'This is below the High sensitivity level, so expect more ordinary words to be hidden as well.')}
        </RiskNote>
    );
}
