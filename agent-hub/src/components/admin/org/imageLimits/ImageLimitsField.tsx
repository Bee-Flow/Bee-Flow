import { useId } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { IMAGE_LIMIT_WINDOWS, MAX_IMAGE_LIMIT } from '@/utils/imageLimits';
import type { ImageLimitWindow, ImageLimits, ImageLimitsInput } from '@/utils/imageLimits';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { TextField } from '@/ui/fields';

/** The label key and English text of each window's input. */
const WINDOW_LABELS: Record<ImageLimitWindow, { key: string; en: string }> = {
    hour: { key: 'image_limits.window_hour', en: 'Per hour' },
    day: { key: 'image_limits.window_day', en: 'Per 24 hours' },
    week: { key: 'image_limits.window_week', en: 'Per 7 days' },
    month: { key: 'image_limits.window_month', en: 'Per 30 days' },
};

interface ImageLimitsFieldProps {
    value: ImageLimitsInput;
    onChange: (next: ImageLimitsInput) => void;
    /** The heading of the four inputs. */
    label: string;
    /** What this level means (who it applies to, what an empty window does). */
    hint?: string;
    /** A quieter heading, for the inline editors of the organisation panel. */
    compact?: boolean;
    /** The limits an empty window falls back to (the organisation's), shown in place of "Not set". */
    inherited?: ImageLimits | null;
}

/**
 * Four small whole-number inputs, one per rolling window. Empty is "not set"
 * (the next level decides), 0 is "no limit". The parent keeps the texts and
 * turns them into the request value with parseImageLimitsInput.
 */
export default function ImageLimitsField({ value, onChange, label, hint, compact = false, inherited = null }: ImageLimitsFieldProps) {
    const { t } = useTranslation();
    const baseId = useId();
    const notSet = t('image_limits.not_set', 'Not set');
    return (
        <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className={cx('mb-1.5 p-0 font-medium text-[var(--ui-text)]', compact ? TEXT_SM : TEXT_MD)}>{label}</legend>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {IMAGE_LIMIT_WINDOWS.map(window => {
                    const id = `${baseId}-${window}`;
                    return (
                        <div key={window} className="min-w-0">
                            <label htmlFor={id} className={cx('mb-1 block text-[var(--ui-text-muted)]', TEXT_SM)}>{t(WINDOW_LABELS[window].key, WINDOW_LABELS[window].en)}</label>
                            <TextField
                                id={id}
                                type="number"
                                min="0"
                                max={MAX_IMAGE_LIMIT}
                                step="1"
                                inputMode="numeric"
                                value={value[window]}
                                onChange={e => onChange({ ...value, [window]: e.target.value })}
                                placeholder={typeof inherited?.[window] === 'number' && inherited[window] > 0
                                    ? t('image_gen.inherited', 'Organisation: {limit}', { limit: inherited[window] })
                                    : notSet}
                                className="w-full tabular-nums"
                            />
                        </div>
                    );
                })}
            </div>
            <p className={cx('m-0 mt-1.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {hint ? `${hint} ` : ''}{t('image_limits.rules_hint', 'Empty: not set. 0: no limit.')}
            </p>
        </fieldset>
    );
}
